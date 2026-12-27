/**
 * Where the FD judge's inputs come from. The same sources and env vars as the mock playground
 * (automation-mock-playground-service/src/fd/fd-config.ts), so the judge replays a run against
 * the same route table and spec the counterparty used.
 *
 * - Route table: env `FD_ROUTE_TABLE` (a path to fd_routes.yaml) or, failing that, the config
 *   service: `GET {CONFIG_SERVICE_URL}/api-service/fdRoutes?domain=&version=` → `{data: <table>}`.
 * - Spec: env `FD_SPEC`, a path to the FD OpenAPI YAML.
 * - Registry keys (to verify an issuer's quote signatures when the NP is the issuer): env
 *   `FD_REGISTRY_URL` (else `REGISTRY_URL`): `POST <url>/lookup {subscriber_id, ukId}`, as
 *   fd-gate does. Sign the lookup with the workbench's FD_SUBSCRIBER_ID, FD_UNIQUE_KEY_ID, and
 *   FD_SIGNING_PRIVATE_KEY when a signing key is configured. With no URL, quotes cannot be verified.
 * - Identity fallback: env `FD_SUBSCRIBER_ID` / `FD_SUBSCRIBER_URI`, used only when the recorded
 *   run holds no message the workbench sent.
 *
 * Every missing input is an `FdConfigError`: the FD report fails closed and names it.
 */
import axios from "axios";
import { readFile } from "fs/promises";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { FdIdentity } from "./engine";

export class FdConfigError extends Error {
  constructor(message: string) {
    super(`[FD] ${message}`);
    this.name = "FdConfigError";
  }
}

const ROUTE_TABLE_TTL_MS = 10 * 60 * 1000;
const routeTableCache = new Map<string, { value: unknown; at: number }>();
let specText: Promise<string> | null = null;

/** The FD route table for a build: fd_routes.yaml text, or the table object from the config service. */
export async function fetchFdRouteTableSource(domain: string, version: string): Promise<unknown> {
  const override = process.env.FD_ROUTE_TABLE;
  const key = override ? `file:${override}` : `${domain}::${version}`;
  const hit = routeTableCache.get(key);
  if (hit && Date.now() - hit.at < ROUTE_TABLE_TTL_MS) return hit.value;

  let value: unknown;
  if (override) {
    try {
      value = await readFile(override, "utf8");
    } catch (e) {
      throw new FdConfigError(`cannot read the route table FD_ROUTE_TABLE=${override}: ${(e as Error).message}`);
    }
  } else {
    const base = process.env.CONFIG_SERVICE_URL;
    let missing: string | undefined;
    if (!base) {
      missing = "CONFIG_SERVICE_URL is not set";
    } else {
      try {
        const res = await axios.get(`${base.replace(/\/$/, "")}/api-service/fdRoutes`, { params: { domain, version }, timeout: 10_000 });
        value = (res.data as { data?: unknown })?.data;
        if (!value) missing = "the config service returned an empty route table";
      } catch (e) {
        const status = axios.isAxiosError(e) ? e.response?.status : undefined;
        missing = `GET ${base}/api-service/fdRoutes → ${status ?? (e as Error).message}`;
      }
    }
    // No table of record: derive it from the FD spec, by the same rules the build uses.
    if (missing) value = await routeTableFromSpec(domain, version, missing);
  }
  routeTableCache.set(key, { value, at: Date.now() });
  return value;
}

/**
 * The route table derived from the FD spec (`FD_SPEC`), for when there is no `FD_ROUTE_TABLE`
 * and the config service has none (its db drops `fdRoutes` until build-tools carries it).
 */
async function routeTableFromSpec(domain: string, version: string, why: string): Promise<unknown> {
  let derive: (spec: string) => { domain: string; version: string };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    derive = require("@ondc/fd-contract").deriveRouteTable;
  } catch (e) {
    throw new FdConfigError(`no route table for ${domain} ${version} (${why}) and @ondc/fd-contract cannot derive one: ${(e as Error).message}`);
  }
  const table = derive(await readFdSpecSource());
  if (table.domain !== domain || table.version !== version) {
    throw new FdConfigError(`no route table for ${domain} ${version} (${why}), and FD_SPEC is ${table.domain} ${table.version}`);
  }
  return table;
}

/** The FD OpenAPI document as text, from env `FD_SPEC` (read once). */
export function readFdSpecSource(): Promise<string> {
  const path = process.env.FD_SPEC;
  if (!path) return Promise.reject(new FdConfigError("FD_SPEC is not set: point it at the FD OpenAPI YAML"));
  if (!specText) {
    specText = readFile(path, "utf8").catch((e) => {
      specText = null;
      throw new FdConfigError(`cannot read the FD spec FD_SPEC=${path}: ${(e as Error).message}`);
    });
  }
  return specText;
}

/** The workbench identity from env, when the run itself does not show it. */
export function fdIdentityFromEnv(): FdIdentity | undefined {
  const subscriberId = process.env.FD_SUBSCRIBER_ID;
  const subscriberUri = process.env.FD_SUBSCRIBER_URI;
  if (!subscriberId || !subscriberUri) return undefined;
  return { subscriberId, subscriberUri };
}

const KEY_TTL_MS = 10 * 60 * 1000;
const keyCache = new Map<string, { key: string; at: number }>();

/** Match the ONDC lookup signature used by the FD playground. */
function registryLookupSigner(env: NodeJS.ProcessEnv) {
  const { FD_SIGNING_PRIVATE_KEY: encodedKey, FD_SUBSCRIBER_ID: subscriberId, FD_UNIQUE_KEY_ID: keyId } = env;
  if (!encodedKey) return undefined;
  if (!subscriberId || !keyId) {
    throw new FdConfigError("FD_SUBSCRIBER_ID and FD_UNIQUE_KEY_ID are required for Registry lookup signing");
  }
  const rawKey = Buffer.from(encodedKey, "base64");
  if (rawKey.length !== 32 && rawKey.length !== 64) {
    throw new FdConfigError("FD_SIGNING_PRIVATE_KEY must contain a Base64 Ed25519 seed or secret key");
  }
  // Node imports the Ed25519 seed with its PKCS#8 DER prefix.
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), rawKey.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
  return (body: string) => {
    const created = Math.floor(Date.now() / 1000);
    const expires = created + 300;
    const digest = createHash("blake2b512").update(body).digest("base64");
    const signing = `(created): ${created}\n(expires): ${expires}\ndigest: BLAKE-512=${digest}`;
    const signature = sign(null, Buffer.from(signing), key).toString("base64");
    return `Signature keyId="${subscriberId}|${keyId}|ed25519",algorithm="ed25519",created="${created}",expires="${expires}",headers="(created) (expires) digest",signature="${signature}"`;
  };
}

/**
 * A Registry key lookup for quote signatures, or undefined when no registry is configured. A
 * failed lookup throws, so the engine reports the signature as unverified (fail closed); failures
 * are not cached.
 */
export function fdRegistryKeyLookup(env: NodeJS.ProcessEnv = process.env): ((subscriberId: string, uniqueKeyId: string) => Promise<string>) | undefined {
  const url = env.FD_REGISTRY_URL || env.REGISTRY_URL;
  if (!url) return undefined;
  const endpoint = `${url.replace(/\/$/, "")}/lookup`;
  const signLookup = registryLookupSigner(env);
  return async (subscriberId, uniqueKeyId) => {
    const cacheKey = `${subscriberId}|${uniqueKeyId}`;
    const hit = keyCache.get(cacheKey);
    if (hit && Date.now() - hit.at < KEY_TTL_MS) return hit.key;
    const body = JSON.stringify({ subscriber_id: subscriberId, ukId: uniqueKeyId });
    const headers = {
      "Content-Type": "application/json",
      ...(signLookup && { Authorization: signLookup(body) }),
    };
    let data: unknown;
    try {
      ({ data } = await axios.post(endpoint, body, {
        headers,
        timeout: 5_000,
        ...(signLookup && { maxRedirects: 0 }),
      }));
    } catch (e) {
      // Axios errors can carry the signed request headers. Keep them out of report output.
      const status = axios.isAxiosError(e) ? e.response?.status : undefined;
      throw new FdConfigError(status ? `Registry lookup returned HTTP ${status}` : "Registry lookup request failed");
    }
    const entries: unknown[] = Array.isArray(data) ? data : [];
    const keyOf = (e: unknown) => (e && typeof e === "object" ? (e as Record<string, unknown>) : {});
    const exact = entries.map(keyOf).find(
      (e) => typeof e.signing_public_key === "string" && (e.ukId === uniqueKeyId || e.unique_key_id === uniqueKeyId)
    );
    const any = entries.map(keyOf).find(
      (e) => typeof e.signing_public_key === "string" && e.ukId === undefined && e.unique_key_id === undefined
    );
    const key = (exact ?? any)?.signing_public_key;
    if (typeof key !== "string" || !key) throw new Error(`registry lookup: no signing key for ${cacheKey}`);
    keyCache.set(cacheKey, { key, at: Date.now() });
    return key;
  };
}

/** Test hook: forget cached sources and keys. */
export function resetFdConfigCacheForTests(): void {
  routeTableCache.clear();
  keyCache.clear();
  specText = null;
}
