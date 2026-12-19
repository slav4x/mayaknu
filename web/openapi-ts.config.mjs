import { defineConfig } from "@hey-api/openapi-ts";

export default defineConfig({
  input: "../contracts/openapi.json",
  output: "src/generated/api",
  plugins: ["@hey-api/typescript"],
});
