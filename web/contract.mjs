import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const ajv = addFormats(new Ajv({ allowUnionTypes: true }));
const responses = JSON.parse(
  readFileSync(new URL("../contracts/openapi.json", import.meta.url)),
).paths["/api/v1/check"].post.responses;
const validators = new Map();
for (const [status, response] of Object.entries(responses)) {
  const media = response.content["application/json"];
  const validate = ajv.compile(media.schema);
  validators.set(Number(status), validate);
  for (const example of Object.values(media.examples ?? {}))
    assertContract(Number(status), example.value);
}
export function assertContract(status, body) {
  const validate = validators.get(status);
  assert.ok(validate, "Undocumented status " + status);
  assert.ok(validate(body), ajv.errorsText(validate.errors));
}
