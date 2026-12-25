// Bundles upstream's API for workerd. It keeps the loaders and React Native aliases of upstream's Lambda build.
const path = require("path");
const { builtinModules } = require("module");

const upstream = path.join(__dirname, "upstream");
const lambda = require(path.join(upstream, "webpack.lambda.config.js"));
const { DefinePlugin, NormalModuleReplacementPlugin } = require(path.join(upstream, "node_modules/webpack"));
// Upstream's MCP reference reads its texts from files. src/referenceFiles.ts has them.
const readsReference = (request, { issuer }) => request === "fs" && issuer.endsWith("/lambda/mcp/reference.ts");
const modules = [path.join(upstream, "node_modules")];

module.exports = {
  mode: "production",
  context: upstream,
  target: "es2022",
  entry: { "worker/index": path.join(__dirname, "src/index.ts") },
  output: {
    path: path.join(__dirname, "build"),
    filename: "[name].js",
    library: { type: "module" },
  },
  experiments: { outputModule: true },
  externals: [
    ({ request, contextInfo }, callback) => {
      if (readsReference(request, contextInfo)) return callback();
      const name = request.replace(/^(node|cloudflare):/, "");
      if (request.startsWith("cloudflare:")) return callback(null, `module ${request}`);
      // Works for `require` and `import`. An ES module external would break `require("stream")`.
      if (builtinModules.includes(name)) return callback(null, `var process.getBuiltinModule("node:${name}")`);
      // Native image rendering. Requests that need it fail.
      if (request === "sharp" || request.startsWith("@resvg/resvg-wasm")) return callback(null, "var undefined");
      callback();
    },
  ],
  module: {
    rules: [
      {
        oneOf: [
          // Upstream's Babel config would turn this repository's modules into CommonJS.
          {
            test: /\.ts$/,
            include: path.join(__dirname, "src"),
            loader: "esbuild-loader",
            options: { target: "es2024" },
          },
          { test: /\.md$/, type: "asset/source" },
          ...lambda.module.rules,
        ],
      },
    ],
    // Inline the dynamic imports, so that the Worker is one file.
    parser: { javascript: { dynamicImportMode: "eager" } },
  },
  resolve: {
    ...lambda.resolve,
    modules: [...modules, "node_modules"],
    // The CommonJS build of react-native-web breaks uniwind's `export *` in an ES module bundle.
    alias: {
      ...lambda.resolve.alias,
      "react-native-web$": path.join(upstream, "node_modules/react-native-web/dist/index.js"),
      rollbar$: path.join(__dirname, "src/rollbar.ts"),
      fflate$: path.join(__dirname, "src/fflate.ts"),
    },
  },
  resolveLoader: { modules },
  plugins: [
    ...lambda.plugins.filter(({ constructor }) => constructor.name === "NormalModuleReplacementPlugin"),
    new NormalModuleReplacementPlugin(/^fs$/, (resource) => {
      if (readsReference(resource.request, resource.contextInfo)) {
        resource.request = path.join(__dirname, "src/referenceFiles.ts");
      }
    }),
    new DefinePlugin({
      ...lambda.plugins.find(({ constructor }) => constructor.name === "DefinePlugin").definitions,
      // One origin for the app and the API. The Worker's HOST variable names it.
      __HOST__: "process.env.HOST",
      __API_HOST__: "process.env.HOST",
    }),
  ],
  optimization: { splitChunks: false, runtimeChunk: false },
  performance: { hints: false },
  devtool: false,
  stats: "errors-only",
};
