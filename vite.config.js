import {defineConfig} from "vite";
import {fileURLToPath} from "node:url";
import {courseServer} from "./scripts/course-server.mjs";

export default defineConfig({
  plugins:[courseServer({root:fileURLToPath(new URL(".",import.meta.url))})],
  // The bake cache holds tens of thousands of files that the dev server only serves; watching them pins the CPU.
  // The Strava login needs the API: in development, the live one, which also sends logins back to localhost.
  server:{proxy:{"/api/strava":{target:"https://ayride.tonton.company",changeOrigin:true}},watch:{ignored:["**/.cache/**"]}},
  test:{include:["test/**/*.test.js"]}
});
