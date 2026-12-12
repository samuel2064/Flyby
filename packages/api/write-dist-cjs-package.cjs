// Marks the compiled output as CommonJS.
//
// packages/api/package.json declares "type": "module", while tsc compiles with
// "module": "commonjs" (the sources use ESM syntax but are emitted as CJS).
// Node resolves a file's module type from the nearest package.json, so
// `node dist/server.js` - the deploy start command in render.yaml and the
// Dockerfile CMD - loads the CommonJS output as an ES module and dies with
// "ReferenceError: exports is not defined in ES module scope".
//
// Writing dist/package.json makes Node treat the build output as CommonJS,
// which is what tsc emitted.
const { writeFileSync } = require("fs");
const { resolve } = require("path");

const target = resolve(__dirname, "dist/package.json");

writeFileSync(target, `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`);
console.log(`[build] wrote ${target} (type: commonjs)`);
