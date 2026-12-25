// The part of DynamoDB's expression language that upstream uses, evaluated on parsed items.
// Everything else fails with the expression and the token that is not supported.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Item = Record<string, any>;
export type Names = Record<string, string>;
export type Values = Partial<Record<string, unknown>>;

type Path = string[];
type Operator = "=" | "<" | ">" | "<=" | ">=" | "BETWEEN" | "IN" | "contains" | "attribute_exists" | "attribute_not_exists";

export interface Clause {
  path: Path;
  operator: Operator;
  operands: unknown[];
}

class Parser {
  private readonly tokens: string[];
  private position = 0;

  constructor(
    private readonly expression: string,
    private readonly names: Names = {},
    private readonly values: Values = {}
  ) {
    this.tokens = expression.match(/[#:]?\w+|<>|<=|>=|\S/g) ?? [];
  }

  public get done(): boolean {
    return this.position >= this.tokens.length;
  }

  public next(): string {
    return this.tokens[this.position++] ?? "";
  }

  public accept(token: string): boolean {
    const found = this.tokens[this.position]?.toUpperCase() === token.toUpperCase();
    this.position += found ? 1 : 0;
    return found;
  }

  public expect(token: string): void {
    if (!this.accept(token)) {
      this.position += 1;
      this.fail();
    }
  }

  /** Fail at the token that was read last. */
  public fail(): never {
    const token = this.tokens[this.position - 1] ?? "the end";
    throw new Error(`Unsupported expression "${this.expression}" at "${token}"`);
  }

  public path(): Path {
    const path: Path = [];
    do {
      const token = this.next();
      const name = token.startsWith("#") ? this.names[token] : token;
      if (name == null || !/^#?\w+$/.test(token)) {
        this.fail();
      }
      path.push(name);
    } while (this.accept("."));
    return path;
  }

  public value(): unknown {
    const token = this.next();
    const value = token.startsWith(":") ? this.values[token] : undefined;
    return value === undefined ? this.fail() : value;
  }

  public list<T>(read: () => T): T[] {
    const list: T[] = [];
    do {
      list.push(read());
    } while (this.accept(","));
    return list;
  }

  public clause(): Clause {
    for (const operator of ["attribute_exists", "attribute_not_exists", "contains"] as const) {
      if (this.accept(operator)) {
        this.expect("(");
        const path = this.path();
        const operands = [];
        if (operator === "contains") {
          this.expect(",");
          operands.push(this.value());
        }
        this.expect(")");
        return { path, operator, operands };
      }
    }
    const path = this.path();
    const operator = this.next().toUpperCase();
    switch (operator) {
      case "=":
      case "<":
      case ">":
      case "<=":
      case ">=":
        return { path, operator, operands: [this.value()] };
      case "BETWEEN": {
        const from = this.value();
        this.expect("AND");
        return { path, operator, operands: [from, this.value()] };
      }
      case "IN": {
        this.expect("(");
        const operands = this.list(() => this.value());
        this.expect(")");
        return { path, operator, operands };
      }
      default:
        return this.fail();
    }
  }
}

function get(item: Item, path: Path): unknown {
  return path.reduce<unknown>((value, name) => (isMap(value) ? value[name] : undefined), item);
}

function isMap(value: unknown): value is Item {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

/** Like DynamoDB, values of different types never compare. */
function compares(a: unknown, b: unknown, test: (order: number) => boolean): boolean {
  if ((typeof a === "string" && typeof b === "string") || (typeof a === "number" && typeof b === "number")) {
    return test(a < b ? -1 : a > b ? 1 : 0);
  }
  return false;
}

/** Parse clauses that are joined by AND. */
export function parseCondition(expression: string, names?: Names, values?: Values): Clause[] {
  const parser = new Parser(expression, names, values);
  const clauses: Clause[] = [];
  do {
    clauses.push(parser.clause());
  } while (parser.accept("AND"));
  if (!parser.done) {
    parser.next();
    parser.fail();
  }
  return clauses;
}

export function matches(item: Item, clauses: Clause[]): boolean {
  return clauses.every(({ path, operator, operands }) => {
    const actual = get(item, path);
    const [first, second] = operands;
    switch (operator) {
      case "=":
        return actual === first;
      case "<":
        return compares(actual, first, (order) => order < 0);
      case ">":
        return compares(actual, first, (order) => order > 0);
      case "<=":
        return compares(actual, first, (order) => order <= 0);
      case ">=":
        return compares(actual, first, (order) => order >= 0);
      case "BETWEEN":
        return compares(actual, first, (order) => order >= 0) && compares(actual, second, (order) => order <= 0);
      case "IN":
        return operands.includes(actual);
      case "contains":
        return typeof actual === "string"
          ? typeof first === "string" && actual.includes(first)
          : Array.isArray(actual) && actual.includes(first);
      case "attribute_exists":
        return actual !== undefined;
      case "attribute_not_exists":
        return actual === undefined;
    }
  });
}

export function parseProjection(expression: string, names?: Names): Path[] {
  const parser = new Parser(expression, names);
  const paths = parser.list(() => parser.path());
  if (!parser.done) {
    parser.next();
    parser.fail();
  }
  return paths;
}

/** Copy only the given paths. Paths the item does not have are left out. */
export function project(item: Item, paths: Path[]): Item {
  const result: Item = {};
  for (const path of paths) {
    const value = get(item, path);
    if (value !== undefined) {
      const parent = path.slice(0, -1).reduce<Item>((map, name) => (map[name] ??= {}), result);
      parent[path[path.length - 1]] = value;
    }
  }
  return result;
}

/** Apply SET and ADD to the item in place and return the changed paths. */
export function update(item: Item, expression: string, names?: Names, values?: Values): Path[] {
  const parser = new Parser(expression, names, values);
  const changes: { path: Path; value: unknown }[] = [];
  do {
    if (parser.accept("SET")) {
      parser.list(() => {
        const path = parser.path();
        parser.expect("=");
        if (parser.accept("if_not_exists")) {
          parser.expect("(");
          const current = get(item, parser.path());
          parser.expect(",");
          const fallback = parser.value();
          parser.expect(")");
          changes.push({ path, value: current !== undefined ? current : fallback });
        } else {
          changes.push({ path, value: parser.value() });
        }
      });
    } else if (parser.accept("ADD")) {
      parser.list(() => {
        const path = parser.path();
        const current = get(item, path) ?? 0;
        const amount = parser.value();
        if (typeof current !== "number" || typeof amount !== "number") {
          throw new Error(`ADD needs numbers: "${expression}"`);
        }
        changes.push({ path, value: current + amount });
      });
    } else {
      parser.next();
      parser.fail();
    }
  } while (!parser.done);

  // DynamoDB reads every operand from the item as it was before the update.
  for (const { path, value } of changes) {
    const parent = get(item, path.slice(0, -1));
    if (!isMap(parent)) {
      throw new Error(`The item has no map at "${path.slice(0, -1).join(".")}": "${expression}"`);
    }
    parent[path[path.length - 1]] = value;
  }
  return changes.map(({ path }) => path);
}
