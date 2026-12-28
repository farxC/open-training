import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative, sep } from "path";

/**
 * Every tappable element needs a role. react-native-web renders a bare
 * Pressable as a <div>, which screen readers do not announce as a control and
 * which keyboards cannot reach as one. The guard reads each opening tag of the
 * touchable components and fails when none of accessibilityRole, role or a
 * props spread is present.
 */
const TOUCHABLE = /<(Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback)\b/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** Text of an opening tag, from "<" to the matching ">" (braces and strings balanced). */
export function openingTag(source: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote && source[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
    } else if (ch === ">" && depth === 0 && source[i - 1] !== "=") {
      return source.slice(start, i + 1);
    }
  }
  return source.slice(start);
}

describe("touchable roles", () => {
  const repoRoot = join(__dirname, "..", "..");
  const files = ["app", "src"].flatMap((root) => sourceFiles(join(repoRoot, root)));

  it("reads an opening tag across nested braces", () => {
    const source = `<Pressable onPress={() => a > b} style={{ x: 1 }}>x</Pressable>`;
    expect(openingTag(source, 0)).toBe(`<Pressable onPress={() => a > b} style={{ x: 1 }}>`);
  });

  it("gives every Pressable/Touchable an accessibilityRole or role", () => {
    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(TOUCHABLE)) {
        const tag = openingTag(source, match.index!);
        if (/accessibilityRole=|\brole=|\{\.\.\.[A-Za-z]*[pP]rops\}/.test(tag)) continue;
        const line = source.slice(0, match.index).split("\n").length;
        missing.push(`${relative(repoRoot, file).split(sep).join("/")}:${line}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
