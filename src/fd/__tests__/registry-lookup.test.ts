import axios from "axios";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { fdRegistryKeyLookup, resetFdConfigCacheForTests } from "../config";

const registryUrl = "https://registry.example/v2.0/";

afterEach(() => {
  jest.restoreAllMocks();
  resetFdConfigCacheForTests();
});

it("signs the exact Registry request body with the workbench identity", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32);
  const post = jest.spyOn(axios, "post").mockResolvedValue({
    data: [
      { ukId: "old-key", signing_public_key: "old-public-key" },
      { ukId: "issuer-key", signing_public_key: "issuer-public-key" },
    ],
  });
  const lookup = fdRegistryKeyLookup({
    FD_REGISTRY_URL: registryUrl,
    FD_SUBSCRIBER_ID: "workbench.example",
    FD_UNIQUE_KEY_ID: "workbench-key",
    FD_SIGNING_PRIVATE_KEY: seed.toString("base64"),
  })!;

  await expect(lookup("issuer.example", "issuer-key")).resolves.toBe("issuer-public-key");
  const [url, body, options] = post.mock.calls[0];
  if (typeof body !== "string") throw new Error("Expected a serialized lookup body");
  expect(url).toBe(`${registryUrl}lookup`);
  expect(JSON.parse(body)).toEqual({ subscriber_id: "issuer.example", ukId: "issuer-key" });
  expect(options?.maxRedirects).toBe(0);
  const authorization = String(options?.headers?.Authorization);
  expect(authorization).toContain('keyId="workbench.example|workbench-key|ed25519"');
  const params = Object.fromEntries([...authorization.matchAll(/(\w+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
  const digest = createHash("blake2b512").update(body).digest("base64");
  const signing = `(created): ${params.created}\n(expires): ${params.expires}\ndigest: BLAKE-512=${digest}`;
  expect(verify(null, Buffer.from(signing), publicKey, Buffer.from(params.signature, "base64"))).toBe(true);
  await expect(lookup("issuer.example", "issuer-key")).resolves.toBe("issuer-public-key");
  expect(post).toHaveBeenCalledTimes(1);
});

it("keeps unsigned lookups available and reports HTTP failures without request headers", async () => {
  const post = jest.spyOn(axios, "post").mockRejectedValue({
    isAxiosError: true,
    response: { status: 401 },
    config: { headers: { Authorization: "example-signature" } },
  });
  const lookup = fdRegistryKeyLookup({ REGISTRY_URL: registryUrl })!;

  await expect(lookup("issuer.example", "issuer-key")).rejects.toThrow("Registry lookup returned HTTP 401");
  expect(post.mock.calls[0][2]?.headers?.Authorization).toBeUndefined();
});
