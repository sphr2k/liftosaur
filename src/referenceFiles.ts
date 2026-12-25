/** Replaces `fs` for upstream's MCP reference, which reads files next to the Lambda. The bundle contains them. */
declare const require: { context(directory: string, deep: boolean, filter: RegExp): Files };
interface Files {
  (name: string): string;
  keys(): string[];
}

const llms = require.context("../upstream/llms", false, /(liftoscript_llm|liftoscript_examples|liftograph_llm|program_design|exercises)\.md$/);
const programs = require.context("../upstream/programs/builtin", false, /\.md$/);

const files = new Map<string, string>([
  ...llms.keys().map((name) => [`/llms/${name.slice(2)}`, llms(name)] as const),
  ...programs.keys().map((name) => [`/programs/builtin/${name.slice(2)}`, programs(name)] as const),
]);

export const existsSync = (path: string) => [...files.keys()].some((name) => name.startsWith(`${path}/`));

export const readdirSync = (path: string) =>
  [...files.keys()].filter((name) => name.startsWith(`${path}/`)).map((name) => name.slice(path.length + 1));

export function readFileSync(path: string): string {
  const content = files.get(path);
  if (content === undefined) throw new Error(`${path} is not in the bundle`);
  return content;
}
