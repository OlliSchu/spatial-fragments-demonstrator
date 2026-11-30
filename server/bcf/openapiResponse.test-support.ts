import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import type {
  IOpenAPIResponseValidator,
  OpenAPIResponseValidatorArgs,
} from "openapi-response-validator";
import { parse } from "yaml";

/**
 * Validates responses against the pinned BCF contract.
 *
 * The pinned contract is the standing check on every served response, so a
 * field that drifts out of schema fails here rather than at a client.
 */

interface OpenApiOperation {
  responses?: Record<string, unknown>;
}

interface OpenApiDocument {
  openapi?: string;
  info?: { version?: string };
  paths?: Record<string, Record<string, OpenApiOperation>>;
  components?: Record<string, unknown>;
}

const CONTRACT_PATH = path.resolve(
  import.meta.dirname,
  "../../contracts/bcf-api/openapi.yaml",
);

const require = createRequire(import.meta.url);
const { default: OpenAPIResponseValidator } =
  require("openapi-response-validator") as {
    default: new (
      options: OpenAPIResponseValidatorArgs,
    ) => IOpenAPIResponseValidator;
  };

const contract = parse(
  await readFile(CONTRACT_PATH, "utf8"),
) as OpenApiDocument;

assert.equal(contract.openapi, "3.0.2");
assert.equal(contract.info?.version, "3.0");

const validators = new Map<string, IOpenAPIResponseValidator>();

function responseValidator(
  pathTemplate: string,
  method: string,
): IOpenAPIResponseValidator {
  const normalizedMethod = method.toLowerCase();
  const key = `${normalizedMethod} ${pathTemplate}`;
  const existing = validators.get(key);
  if (existing) return existing;

  const operation = contract.paths?.[pathTemplate]?.[normalizedMethod];
  assert.ok(operation, `The OpenAPI contract has no operation for ${key}.`);
  assert.ok(
    operation.responses,
    `The OpenAPI contract has no responses for ${key}.`,
  );

  const validator = new OpenAPIResponseValidator({
    responses: operation.responses,
    components: contract.components,
  } as OpenAPIResponseValidatorArgs);
  validators.set(key, validator);
  return validator;
}

export async function readBcfContractResponse(
  response: Response,
  pathTemplate: string,
  method = "get",
): Promise<unknown> {
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json(?:;|$)/u,
  );

  const payload: unknown = await response.json();
  const error = responseValidator(pathTemplate, method).validateResponse(
    String(response.status),
    structuredClone(payload),
  );
  assert.equal(
    error,
    undefined,
    `${method.toUpperCase()} ${pathTemplate} returned an invalid ${response.status} response:\n${JSON.stringify(error, null, 2)}`,
  );
  return payload;
}

/** Every path template the contract pins. Used to prove nothing 404s. */
export function contractPathTemplates(): string[] {
  return Object.keys(contract.paths ?? {});
}
