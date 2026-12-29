import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

export default defineConfig([
  ...next,
  ...ts,
  // Image URLs belong to the connected R2 bucket and cannot be known at build time.
  { rules: { "@next/next/no-img-element": "off" } },
  globalIgnores(["out/**", ".next/**", ".wrangler/**", "next-env.d.ts"]),
]);
