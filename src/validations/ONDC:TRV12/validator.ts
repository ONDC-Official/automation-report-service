import { Payload, TestResult } from "../../types/payload";
import { createDomainValidator } from "../shared/baseValidator";
import { ackResponseSchema } from "../shared/responseSchemas";
import { checkJsonResponse } from "../shared/schemaValidator";

const resolveVersion = (element: Payload): string | undefined =>
  element?.jsonRequest?.context?.version || "2.0.0";

const checkJsonResponseWithSchema = (jsonResponse: any, testResults: TestResult) =>
  checkJsonResponse(jsonResponse, testResults, ackResponseSchema);

export const validate = createDomainValidator(resolveVersion, checkJsonResponseWithSchema);
