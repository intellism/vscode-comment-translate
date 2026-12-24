import {
    parseMarkdownLines,
    extractTranslatableTexts,
    reconstructDocument,
    translateMarkdownDocument,
    stripBoldInitial,
    restoreBoldInitial,
    replaceInlinePlaceholders,
    restoreInlinePlaceholders,
} from "../../../src/syntax/markdownDocument";
import { getFixtureFile } from "../mocks";

jest.mock("../../../src/translate/manager", () => {
    return {
        translateManager: {
            translate: jest.fn(),
            link: jest.fn(),
            opts: {
                to: "zh-CN",
            },
        },
    };
});

// ── Bold initial letter handling ─────────────────────────────────────────

describe("stripBoldInitial", () => {
    it("should strip bold initial letter when followed by rest of word without space", () => {
        const result = stripBoldInitial("**T**his is a test");
        expect(result.stripped).toBe("This is a test");
        expect(result.letter).toBe("T");
    });

    it("should not strip when bold wraps a full word with space after", () => {
        const result = stripBoldInitial("**Multiple** words in bold");
        expect(result.stripped).toBe("**Multiple** words in bold");
        expect(result.letter).toBeNull();
    });

    it("should handle lowercase bold initial", () => {
        const result = stripBoldInitial("**a**nother test");
        expect(result.stripped).toBe("another test");
        expect(result.letter).toBe("a");
    });

    it("should return original text when no bold initial pattern", () => {
        const result = stripBoldInitial("Normal text without bold");
        expect(result.stripped).toBe("Normal text without bold");
        expect(result.letter).toBeNull();
    });
});

describe("restoreBoldInitial", () => {
    it("should restore bold initial on translated text", () => {
        const result = restoreBoldInitial("这是一个测试", "T");
        expect(result).toBe("**这**是一个测试");
    });

    it("should restore bold initial for English text", () => {
        const result = restoreBoldInitial("Another test", "A");
        expect(result).toBe("**A**nother test");
    });

    it("should not modify when letter is null", () => {
        const result = restoreBoldInitial("Normal text", null);
        expect(result).toBe("Normal text");
    });

    it("should handle empty translated text", () => {
        const result = restoreBoldInitial("", "T");
        expect(result).toBe("");
    });
});

// ── Inline placeholder handling ──────────────────────────────────────────

describe("replaceInlinePlaceholders", () => {
    it("should replace inline code with placeholders", () => {
        const { cleaned, entries } = replaceInlinePlaceholders("Use `console.log` to debug");
        expect(cleaned).not.toContain("`console.log`");
        expect(entries.length).toBe(1);
        expect(entries[0].original).toBe("`console.log`");
    });

    it("should replace inline math with placeholders", () => {
        const { cleaned, entries } = replaceInlinePlaceholders("The formula $x^2 + y^2 = z^2$ is well known");
        expect(cleaned).not.toContain("$x^2 + y^2 = z^2$");
        expect(entries.length).toBe(1);
        expect(entries[0].original).toBe("$x^2 + y^2 = z^2$");
    });

    it("should replace images with placeholders", () => {
        const { cleaned, entries } = replaceInlinePlaceholders("See ![alt text](image.png) for details");
        expect(cleaned).not.toContain("![alt text](image.png)");
        expect(entries.some(entry => entry.original === "![alt text](image.png)")).toBe(true);
    });

    it("should handle links by keeping text translatable", () => {
        const { cleaned, entries } = replaceInlinePlaceholders("Visit [our website](https://example.com) today");
        // The link text "our website" should remain in the cleaned text
        expect(cleaned).toContain("our website");
        // The URL part should be in a placeholder
        expect(entries.some(entry => entry.original.includes("https://example.com"))).toBe(true);
    });

    it("should handle multiple inline elements", () => {
        const result = replaceInlinePlaceholders("Use `code` and $math$ together");
        expect(result.entries.length).toBe(2);
    });
});

describe("restoreInlinePlaceholders", () => {
    it("should restore all placeholders back to original", () => {
        const original = "Use `console.log` and $x^2$ together";
        const { cleaned, entries } = replaceInlinePlaceholders(original);
        const restored = restoreInlinePlaceholders(cleaned, entries);
        expect(restored).toBe(original);
    });

    it("should restore originals that contain '$' replacement patterns literally", () => {
        const original = "Use `$&` and `$'` and `$$` here";
        const { cleaned, entries } = replaceInlinePlaceholders(original);
        const restored = restoreInlinePlaceholders(cleaned, entries);
        expect(restored).toBe(original);
    });
});

// ── Line parsing ─────────────────────────────────────────────────────────

describe("parseMarkdownLines", () => {
    it("should mark YAML front matter as non-translatable", () => {
        const source = `---
title: Hello
date: 2024-01-01
---

# Hello`;
        const metas = parseMarkdownLines(source);
        // Lines 0-3 are YAML front matter (---, title, date, ---)
        expect(metas[0].translatable).toBe(false);
        expect(metas[1].translatable).toBe(false);
        expect(metas[2].translatable).toBe(false);
        expect(metas[3].translatable).toBe(false);
        // Line 4 is empty
        expect(metas[4].translatable).toBe(false);
        // Line 5 is heading
        expect(metas[5].translatable).toBe(true);
        expect(metas[5].textToTranslate).toBe("Hello");
    });

    it("should mark fenced code blocks as non-translatable", () => {
        const source = `Some text

\`\`\`javascript
const x = 1;
console.log(x);
\`\`\`

More text`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true); // "Some text"
        expect(metas[2].translatable).toBe(false); // ```javascript
        expect(metas[3].translatable).toBe(false); // const x = 1;
        expect(metas[4].translatable).toBe(false); // console.log(x);
        expect(metas[5].translatable).toBe(false); // ```
        expect(metas[7].translatable).toBe(true); // "More text"
    });

    it("should mark fenced code blocks as non-translatable with CRLF line endings", () => {
        const source = "Some text\r\n\r\n```js\r\nconst x = 1;\r\n```\r\n\r\nMore text";
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true); // "Some text"
        expect(metas[2].translatable).toBe(false); // ```js
        expect(metas[3].translatable).toBe(false); // const x = 1;
        expect(metas[4].translatable).toBe(false); // ```
        expect(metas[6].translatable).toBe(true); // "More text"
    });

    it("should mark math blocks as non-translatable", () => {
        const source = `Text before

$$
E = mc^2
$$

Text after`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[2].translatable).toBe(false); // $$
        expect(metas[3].translatable).toBe(false); // E = mc^2
        expect(metas[4].translatable).toBe(false); // $$
        expect(metas[6].translatable).toBe(true);
    });

    it("should parse headings with correct prefix", () => {
        const source = `# Title
## Subtitle
### Section`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[0].prefix).toBe("# ");
        expect(metas[0].textToTranslate).toBe("Title");
        expect(metas[1].prefix).toBe("## ");
        expect(metas[1].textToTranslate).toBe("Subtitle");
        expect(metas[2].prefix).toBe("### ");
        expect(metas[2].textToTranslate).toBe("Section");
    });

    it("should parse blockquotes with correct prefix", () => {
        const source = `> This is a quote
> with multiple lines`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[0].prefix).toBe("> ");
        expect(metas[0].textToTranslate).toBe("This is a quote");
        expect(metas[1].prefix).toBe("> ");
        expect(metas[1].textToTranslate).toBe("with multiple lines");
    });

    it("should parse unordered list items", () => {
        const source = `- First item
- Second item
* Third item`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[0].prefix).toBe("- ");
        expect(metas[0].textToTranslate).toBe("First item");
        expect(metas[2].prefix).toBe("* ");
        expect(metas[2].textToTranslate).toBe("Third item");
    });

    it("should parse ordered list items", () => {
        const source = `1. First item
2. Second item`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[0].prefix).toBe("1. ");
        expect(metas[0].textToTranslate).toBe("First item");
        expect(metas[1].prefix).toBe("2. ");
        expect(metas[1].textToTranslate).toBe("Second item");
    });

    it("should mark empty lines as non-translatable", () => {
        const source = `Text

More text`;
        const metas = parseMarkdownLines(source);
        expect(metas[1].translatable).toBe(false);
    });

    it("should mark table separator lines as non-translatable", () => {
        const source = `| Col1 | Col2 |
|------|------|
| A    | B    |`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true); // header row
        expect(metas[1].translatable).toBe(false); // separator
        expect(metas[2].translatable).toBe(true); // data row
    });

    it("should handle bold initial letter pattern", () => {
        const source = `**T**his is a paragraph`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        expect(metas[0].textToTranslate).toBe("This is a paragraph");
        expect(metas[0].prefix).toContain("\x00BOLD_INITIAL\x00");
    });

    it("should NOT treat **Multiple** as bold initial", () => {
        const source = `**Multiple** words in bold`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(true);
        // strong inner text "Multiple" and surrounding text " words in bold"
        // are separate translatable segments joined by \n
        expect(metas[0].textToTranslate).toBe("Multiple\n words in bold");
        expect(metas[0].prefix).not.toContain("BOLD_INITIAL");
    });

    it("should mark HTML block tags as non-translatable", () => {
        const source = `<p align="center">
  <img alt="logo" src="logo.png" />
</p>

Normal text`;
        const metas = parseMarkdownLines(source);
        expect(metas[0].translatable).toBe(false);
        expect(metas[1].translatable).toBe(false);
        expect(metas[2].translatable).toBe(false);
        expect(metas[4].translatable).toBe(true);
    });

    it("should preserve line count", () => {
        const source = `# Title

Paragraph one.

\`\`\`js
code();
\`\`\`

Paragraph two.`;
        const metas = parseMarkdownLines(source);
        expect(metas.length).toBe(source.split("\n").length);
    });
});

// ── Extract translatable texts ───────────────────────────────────────────

describe("extractTranslatableTexts", () => {
    it("should extract only translatable lines", () => {
        const source = `---
title: Test
---

# Hello

\`\`\`js
code();
\`\`\`

World`;
        const metas = parseMarkdownLines(source);
        const texts = extractTranslatableTexts(metas);
        expect(texts).toEqual(["Hello", "World"]);
    });
});

// ── Document reconstruction ──────────────────────────────────────────────

describe("reconstructDocument", () => {
    it("should reconstruct document with translated texts preserving format", () => {
        const source = `# Hello

This is a test.

\`\`\`js
code();
\`\`\`

Goodbye.`;
        const metas = parseMarkdownLines(source);
        const translatedTexts = ["你好", "这是一个测试。", "再见。"];
        const result = reconstructDocument(metas, translatedTexts);
        const resultLines = result.split("\n");
        const sourceLines = source.split("\n");

        expect(resultLines.length).toBe(sourceLines.length);
        expect(resultLines[0]).toBe("# 你好");
        expect(resultLines[2]).toBe("这是一个测试。");
        expect(resultLines[4]).toBe("```js");
        expect(resultLines[5]).toBe("code();");
        expect(resultLines[6]).toBe("```");
        expect(resultLines[8]).toBe("再见。");
    });

    it("should reconstruct bold initial letter", () => {
        const source = `**T**his is bold initial`;
        const metas = parseMarkdownLines(source);
        const translatedTexts = ["这是粗体首字母"];
        const result = reconstructDocument(metas, translatedTexts);
        expect(result).toBe("**这**是粗体首字母");
    });

    it("should reconstruct table rows", () => {
        const source = `| Column 1 | Column 2 |
|----------|----------|
| Cell A   | Cell B   |`;
        const metas = parseMarkdownLines(source);
        const translatedTexts = ["列 1\n列 2", "单元格 A\n单元格 B"];
        const result = reconstructDocument(metas, translatedTexts);
        const lines = result.split("\n");
        expect(lines.length).toBe(3);
        expect(lines[1]).toBe("|----------|----------|");
    });
});

// ── Full translation pipeline ────────────────────────────────────────────

describe("translateMarkdownDocument", () => {
    it("should translate a simple document preserving structure", async () => {
        const source = `# Hello World

This is a paragraph.

- Item one
- Item two`;

        // Mock translate function that prefixes each line with [ZH]
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines.length).toBe(source.split("\n").length);
        expect(lines[0]).toBe("# [ZH]Hello World");
        expect(lines[1]).toBe("");
        expect(lines[2]).toBe("[ZH]This is a paragraph.");
        expect(lines[3]).toBe("");
        expect(lines[4]).toBe("- [ZH]Item one");
        expect(lines[5]).toBe("- [ZH]Item two");
    });

    it("should not translate code blocks", async () => {
        const source = `Text before

\`\`\`python
def hello():
    pass
\`\`\`

Text after`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines[0]).toBe("[ZH]Text before");
        expect(lines[2]).toBe("```python");
        expect(lines[3]).toBe("def hello():");
        expect(lines[4]).toBe("    pass");
        expect(lines[5]).toBe("```");
        expect(lines[7]).toBe("[ZH]Text after");
    });

    it("should not translate YAML front matter", async () => {
        const source = `---
title: Hello
---

# Greeting`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines[0]).toBe("---");
        expect(lines[1]).toBe("title: Hello");
        expect(lines[2]).toBe("---");
        expect(lines[4]).toBe("# [ZH]Greeting");
    });

    it("should not translate math blocks", async () => {
        const source = `Text before

$$
E = mc^2
$$

Text after`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines[0]).toBe("[ZH]Text before");
        expect(lines[2]).toBe("$$");
        expect(lines[3]).toBe("E = mc^2");
        expect(lines[4]).toBe("$$");
        expect(lines[6]).toBe("[ZH]Text after");
    });

    it("should preserve inline code in translated text", async () => {
        const source = "Use `console.log` to debug your code";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            // Simulate translator that just passes through (with placeholders)
            return text;
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result).toContain("`console.log`");
    });

    it("should preserve inline math in translated text", async () => {
        const source = "The formula $x^2 + y^2 = z^2$ is Pythagorean";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text;
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result).toContain("$x^2 + y^2 = z^2$");
    });

    it("should handle bold initial letter correctly", async () => {
        const source = `**T**his is a paragraph with bold initial letter.`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            // Translator receives "This is a paragraph with bold initial letter."
            expect(text).toContain("This is a paragraph");
            return "这是一个带有粗体首字母的段落。";
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        // Should restore bold initial on the first character of translated text
        expect(result).toBe("**这**是一个带有粗体首字母的段落。");
    });

    it("should return source unchanged when nothing is translatable", async () => {
        const source = `\`\`\`js
code();
\`\`\``;

        const mockTranslate = jest.fn();
        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result).toBe(source);
        expect(mockTranslate).not.toHaveBeenCalled();
    });

    it("should handle document with all features combined", async () => {
        const source = `---
title: Test
---

# Introduction

**T**his is a document with many features.

## Code

\`\`\`python
def hello():
    return 42
\`\`\`

## Math

$$
\\int_0^1 x^2 dx
$$

Inline math $\\alpha$ is preserved.

> A blockquote here

- List item one
- List item two

| Col1 | Col2 |
|------|------|
| A    | B    |

The end.`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const sourceLines = source.split("\n");
        const resultLines = result.split("\n");

        // Line count must match
        expect(resultLines.length).toBe(sourceLines.length);

        // YAML front matter preserved
        expect(resultLines[0]).toBe("---");
        expect(resultLines[1]).toBe("title: Test");
        expect(resultLines[2]).toBe("---");

        // Heading translated
        expect(resultLines[4]).toBe("# [ZH]Introduction");

        // Code block preserved (line 10-13)
        expect(resultLines[10]).toBe("```python");
        expect(resultLines[11]).toBe("def hello():");
        expect(resultLines[12]).toBe("    return 42");
        expect(resultLines[13]).toBe("```");

        // Math block preserved (line 17-19)
        expect(resultLines[17]).toBe("$$");
        expect(resultLines[18]).toBe("\\int_0^1 x^2 dx");
        expect(resultLines[19]).toBe("$$");

        // Blockquote translated (line 23)
        expect(resultLines[23]).toMatch(/^> /);

        // List items translated (line 25-26)
        expect(resultLines[25]).toMatch(/^- /);
        expect(resultLines[26]).toMatch(/^- /);

        // Table separator preserved (line 29)
        expect(resultLines[29]).toBe("|------|------|");
    });
});

// ── Fixture file tests ───────────────────────────────────────────────────

describe("parseMarkdownLines with fixture files", () => {
    it("should parse markdown-with-frontmatter.md preserving line count", async () => {
        const source = await getFixtureFile("markdown-with-frontmatter.md");
        const metas = parseMarkdownLines(source);
        expect(metas.length).toBe(source.split("\n").length);

        // YAML front matter (lines 0-6) should be non-translatable
        for (let i = 0; i <= 6; i++) {
            expect(metas[i].translatable).toBe(false);
        }
    });

    it("should parse markdown-with-math.md preserving math blocks", async () => {
        const source = await getFixtureFile("markdown-with-math.md");
        const metas = parseMarkdownLines(source);
        expect(metas.length).toBe(source.split("\n").length);

        // Find math block lines and verify they are non-translatable
        const mathBlockLines = metas.filter(
            (meta) => meta.raw.trim() === "$$" || meta.raw.includes("\\int") || meta.raw.includes("\\sum") || meta.raw.includes("\\frac")
        );
        mathBlockLines.forEach((meta) => {
            expect(meta.translatable).toBe(false);
        });
    });

    it("should parse markdown-bold-initial.md handling bold initials", async () => {
        const source = await getFixtureFile("markdown-bold-initial.md");
        const metas = parseMarkdownLines(source);

        // Find lines with bold initial pattern
        const boldInitialLines = metas.filter((meta) => meta.prefix.includes("\x00BOLD_INITIAL\x00"));
        expect(boldInitialLines.length).toBeGreaterThan(0);

        // Verify the text sent to translation has the initial merged
        boldInitialLines.forEach((meta) => {
            expect(meta.textToTranslate).not.toMatch(/^\*\*/);
        });
    });

    it("should translate live-share-public-preview.md preserving line count", async () => {
        const source = await getFixtureFile("live-share-public-preview.md");

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .split("\n")
                .map((line) => `[ZH]${line}`)
                .join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result.split("\n").length).toBe(source.split("\n").length);
    });
});

// ── Inline code preservation in lists and tables ─────────────────────────

describe("translateMarkdownDocument with inline code in lists and tables", () => {
    const STREAMING_MODES_SOURCE = `## Preview streaming modes

Canonical key: \`channels.<channel>.streaming\`

Modes:

- \`off\`: disable preview streaming.
- \`partial\`: single preview that is replaced with latest text.
- \`block\`: preview updates in chunked/appended steps.
- \`progress\`: progress/status preview during generation, final answer at completion.

### Channel mapping

| Channel  | \`off\` | \`partial\` | \`block\` | \`progress\`        |
| -------- | ----- | --------- | ------- | ----------------- |
| Telegram | ✅    | ✅        | ✅      | maps to \`partial\` |
| Discord  | ✅    | ✅        | ✅      | maps to \`partial\` |
| Slack    | ✅    | ✅        | ✅      | ✅                |

Slack-only:

- \`channels.slack.nativeStreaming\` toggles Slack native streaming API calls when \`streaming=partial\` (default: \`true\`).

Legacy key migration:

- Telegram: \`streamMode\` + boolean \`streaming\` auto-migrate to \`streaming\` enum.
- Discord: \`streamMode\` + boolean \`streaming\` auto-migrate to \`streaming\` enum.
- Slack: \`streamMode\` auto-migrates to \`streaming\` enum; boolean \`streaming\` auto-migrates to \`nativeStreaming\`.

### Runtime behavior

Telegram:

- Uses Bot API \`sendMessage\` + \`editMessageText\`.
- Preview streaming is skipped when Telegram block streaming is explicitly enabled (to avoid double-streaming).
- \`/reasoning stream\` can write reasoning to preview.

Discord:

- Uses send + edit preview messages.
- \`block\` mode uses draft chunking (\`draftChunk\`).
- Preview streaming is skipped when Discord block streaming is explicitly enabled.

Slack:

- \`partial\` can use Slack native streaming (\`chat.startStream\`/\`append\`/\`stop\`) when available.
- \`block\` uses append-style draft previews.
- \`progress\` uses status preview text, then final answer.`;

    it("should preserve line count", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        expect(result.split("\n").length).toBe(STREAMING_MODES_SOURCE.split("\n").length);
    });

    it("should preserve inline code in list items", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // "- `off`: disable preview streaming." should keep `off` intact
        const offLine = lines.find((line) => line.includes("`off`"));
        expect(offLine).toBeDefined();
        expect(offLine).toContain("`off`");
        expect(offLine).toMatch(/^- /);

        // "- `partial`: ..." should keep `partial` intact
        const partialLine = lines.find((line) => line.startsWith("- ") && line.includes("`partial`"));
        expect(partialLine).toBeDefined();
        expect(partialLine).toContain("`partial`");

        // "- `block`: ..." should keep `block` intact
        const blockLine = lines.find((line) => line.startsWith("- ") && line.includes("`block`"));
        expect(blockLine).toBeDefined();
        expect(blockLine).toContain("`block`");

        // "- `progress`: ..." should keep `progress` intact
        const progressLine = lines.find((line) => line.startsWith("- ") && line.includes("`progress`"));
        expect(progressLine).toBeDefined();
        expect(progressLine).toContain("`progress`");
    });

    it("should preserve table structure and inline code in table cells", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // Table separator should be preserved exactly
        const separatorLine = lines.find((line) => /^\| -/.test(line));
        expect(separatorLine).toBeDefined();

        // Table header should preserve inline code
        const headerLine = lines.find((line) => line.includes("`off`") && line.includes("`partial`") && line.includes("|"));
        expect(headerLine).toBeDefined();
        expect(headerLine).toContain("`off`");
        expect(headerLine).toContain("`partial`");
        expect(headerLine).toContain("`block`");
        expect(headerLine).toContain("`progress`");

        // Table data rows should preserve structure
        const telegramRow = lines.find((line) => line.includes("✅") && line.includes("|") && line.includes("`partial`"));
        expect(telegramRow).toBeDefined();
        // Should still be a valid table row (starts and ends with |)
        expect(telegramRow!.trim()).toMatch(/^\|.*\|$/);
    });

    it("should preserve inline code in complex list items", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // "- `channels.slack.nativeStreaming` toggles..." should keep inline code
        const nativeStreamingLine = lines.find((line) => line.includes("`channels.slack.nativeStreaming`"));
        expect(nativeStreamingLine).toBeDefined();
        expect(nativeStreamingLine).toContain("`channels.slack.nativeStreaming`");
        expect(nativeStreamingLine).toContain("`streaming=partial`");
        expect(nativeStreamingLine).toContain("`true`");

        // "- Uses Bot API `sendMessage` + `editMessageText`." should keep inline code
        const botApiLine = lines.find((line) => line.includes("`sendMessage`"));
        expect(botApiLine).toBeDefined();
        expect(botApiLine).toContain("`sendMessage`");
        expect(botApiLine).toContain("`editMessageText`");

        // "- `block` mode uses draft chunking (`draftChunk`)."
        const draftChunkLine = lines.find((line) => line.includes("`draftChunk`"));
        expect(draftChunkLine).toBeDefined();
        expect(draftChunkLine).toContain("`block`");
        expect(draftChunkLine).toContain("`draftChunk`");
    });

    it("should preserve Canonical key inline code", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // "Canonical key: `channels.<channel>.streaming`" should keep inline code
        const canonicalLine = lines.find((line) => line.includes("`channels.<channel>.streaming`"));
        expect(canonicalLine).toBeDefined();
        expect(canonicalLine).toContain("`channels.<channel>.streaming`");
    });

    it("should translate text portions while keeping inline code", async () => {
        // Simulate a real translation that translates text but not code
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => {
                // Simple mock: replace known English words
                return line
                    .replace("disable preview streaming.", "禁用预览流。")
                    .replace("Preview streaming modes", "预览流模式")
                    .replace("Channel mapping", "频道映射")
                    .replace("Runtime behavior", "运行时行为")
                    .replace("Modes:", "模式：")
                    .replace("Slack-only:", "仅Slack：")
                    .replace("Telegram:", "Telegram：")
                    .replace("Discord:", "Discord：")
                    .replace("Slack:", "Slack：");
            }).join("\n");
        });

        const result = await translateMarkdownDocument(STREAMING_MODES_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // Heading should be translated
        expect(lines[0]).toBe("## 预览流模式");

        // List item with inline code: text translated, code preserved
        const offLine = lines.find((line) => line.includes("`off`") && line.includes("禁用预览流"));
        expect(offLine).toBeDefined();
        expect(offLine).toMatch(/^- /);
        expect(offLine).toContain("`off`");
    });
});

// ── Table cell translation and post-table alignment ──────────────────────

describe("translateMarkdownDocument with table cells and post-table content", () => {
    const TABLE_WITH_CONTENT_SOURCE = `### C. Comparison with Prior Art

Table comparing existing methods:

| Method | Year | Approach | Limitation |
|--------|------|----------|------------|
| Method A [1] | 2020 | Description | Issue |
| Method B [2] | 2021 | Description | Issue |
| Method C [3] | 2023 | Description | Issue |

## III. METHODOLOGY

### A. Problem Formulation`;

    it("should preserve line count with table and post-table content", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(TABLE_WITH_CONTENT_SOURCE, mockTranslate);
        expect(result.split("\n").length).toBe(TABLE_WITH_CONTENT_SOURCE.split("\n").length);
    });

    it("should translate all table cells correctly", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => {
                return line
                    .replace("Method", "方法")
                    .replace("Year", "年份")
                    .replace("Approach", "方法论")
                    .replace("Limitation", "局限性")
                    .replace("Description", "描述")
                    .replace("Issue", "问题");
            }).join("\n");
        });

        const result = await translateMarkdownDocument(TABLE_WITH_CONTENT_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // Table header row: all cells should be translated
        const headerLine = lines[4];
        expect(headerLine).toContain("方法");
        expect(headerLine).toContain("年份");
        expect(headerLine).toContain("方法论");
        expect(headerLine).toContain("局限性");
        // Should still be a valid table row
        expect(headerLine.trim()).toMatch(/^\|.*\|$/);

        // Table separator should be preserved exactly
        expect(lines[5]).toBe("|--------|------|----------|------------|");

        // Data rows should have all cells translated
        const dataRow1 = lines[6];
        expect(dataRow1).toContain("方法 A [1]");
        expect(dataRow1).toContain("2020");
        expect(dataRow1).toContain("描述");
        expect(dataRow1).toContain("问题");
        expect(dataRow1.trim()).toMatch(/^\|.*\|$/);
    });

    it("should NOT misalign content after table rows", async () => {
        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => {
                return line
                    .replace("C. Comparison with Prior Art", "C. 与现有技术的比较")
                    .replace("Table comparing existing methods:", "比较现有方法的表格：")
                    .replace("III. METHODOLOGY", "III. 方法论")
                    .replace("A. Problem Formulation", "A. 问题表述");
            }).join("\n");
        });

        const result = await translateMarkdownDocument(TABLE_WITH_CONTENT_SOURCE, mockTranslate);
        const lines = result.split("\n");

        // Post-table headings should be correctly aligned, NOT shifted
        // Line 10 should be "## III. 方法论" (not table cell content)
        expect(lines[10]).toBe("## III. 方法论");
        // Line 12 should be "### A. 问题表述" (not table cell content)
        expect(lines[12]).toBe("### A. 问题表述");

        // Heading at line 0 should be translated
        expect(lines[0]).toBe("### C. 与现有技术的比较");

        // Paragraph at line 2 should be translated
        expect(lines[2]).toBe("比较现有方法的表格：");
    });

    it("should handle table with mixed translatable and non-translatable cells", async () => {
        const source = `| Name | Code | Value |
|------|------|-------|
| Alpha | \`A\` | 100 |
| Beta | \`B\` | 200 |

Next section here.`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        // Line count preserved
        expect(lines.length).toBe(source.split("\n").length);

        // Inline code in table cells preserved
        const alphaRow = lines[2];
        expect(alphaRow).toContain("`A`");
        expect(alphaRow.trim()).toMatch(/^\|.*\|$/);

        // Post-table content correctly aligned
        expect(lines[5]).toBe("[ZH]Next section here.");
    });
});

// ── Table rows: each cell gets back exactly its own pieces ───────────────

describe("table rows with several text pieces in a cell", () => {
    // Wraps every translated line in <...> so each piece is visible in the output.
    const wrap = async (text: string): Promise<string> =>
        text.split("\n").map((line) => `<${line}>`).join("\n");
    const header = "| A | B | C |\n|---|---|---|\n";

    it.each([
        ["code spans, then a plain cell", "| Set `reg` to `1` now | Description |", "| <Set >`reg`< to >`1`< now> | <Description> |"],
        ["a plain cell, then code spans", "| Name | Set `reg` to `1` now |", "| <Name> | <Set >`reg`< to >`1`< now> |"],
        ["a link inside a cell", "| See [docs](https://x.com) here | Next |", "| <See >[<docs>](https://x.com)< here> | <Next> |"],
        ["an empty cell in between", "| Set `reg` now | | Last |", "| <Set >`reg`< now> | | <Last> |"],
        ["a cell with only a code span", "| `reg` | Value |", "| `reg` | <Value> |"],
        ["an escaped pipe inside a cell", "| a \\| b | c |", "| <a \\| b> | <c> |"],
    ])("maps the translation back cell by cell: %s", async (_name, row, expected) => {
        const result = await translateMarkdownDocument(header + row, wrap);
        expect(result.split("\n")[2]).toBe(expected);
    });

    it("sends no line for empty cells or cells without text", async () => {
        const translate = jest.fn(wrap);
        await translateMarkdownDocument(header + "| Set `reg` now | | `x` |", translate);
        expect(translate).toHaveBeenCalledWith("A\nB\nC\nSet \n now");
    });

    it("keeps a row that ends in an escaped pipe whole", async () => {
        const source = "| A | B |\n|---|---|\n| a | b \\|";
        expect(await translateMarkdownDocument(source, async (text) => text)).toBe(source);
    });
});

// ── Strong/em marker protection ──────────────────────────────────────────

describe("translateMarkdownDocument with strong/em markers", () => {
    it("should preserve ** markers when translating bold-only text", async () => {
        const source = "**Causes:**";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            // Translator should only receive "Causes:" without ** markers
            expect(text).toBe("Causes:");
            return "原因：";
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        // Should wrap translated text with ** markers, no extra spaces
        expect(result).toBe("**原因：**");
    });

    it("should preserve * markers when translating italic-only text", async () => {
        const source = "*Note:*";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            expect(text).toBe("Note:");
            return "注意：";
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result).toBe("*注意：*");
    });

    it("should handle bold text mixed with plain text", async () => {
        const source = "This is **important** information.";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        // ** markers should be preserved tightly around the translated bold text
        // (no space inserted between ** and the translated content)
        expect(result).toContain("**[ZH]important**");
        // The surrounding text should also be translated
        expect(result).toContain("[ZH]This is ");
        expect(result).toContain("[ZH] information.");
    });

    it("should handle bold text in headings", async () => {
        const source = "## **Warning:** Do not proceed";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        expect(result).toMatch(/^## /);
        expect(result).toContain("**");
    });

    it("should handle bold text in list items", async () => {
        const source = `- **Step 1:** Do this
- **Step 2:** Do that`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");
        expect(lines[0]).toMatch(/^- \*\*/);
        expect(lines[1]).toMatch(/^- \*\*/);
        // No space after **
        expect(lines[0]).not.toContain("** ");
        expect(lines[1]).not.toContain("** ");
    });
});

// ── Link protection ─────────────────────────────────────────────────────

describe("translateMarkdownDocument with links", () => {
    it("should not translate link URLs (prevents half-width to full-width corruption)", async () => {
        const source = "Tracks engagement from the [hf-skills](https://huggingface.co/hf-skills) organization for the hackathon leaderboard.";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            // Simulate a translator that would corrupt URLs if they were sent
            return text
                .replace("Tracks engagement from the", "追踪来自")
                .replace("organization for the hackathon leaderboard.", "组织的参与度。");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);

        // The link should be preserved exactly as-is (not sent to translator)
        expect(result).toContain("[hf-skills](https://huggingface.co/hf-skills)");
        // URL should NOT have full-width characters
        expect(result).not.toContain("https：//");
        expect(result).not.toContain("（https");
    });

    it("should preserve multiple links in the same line", async () => {
        const source = "See [docs](https://example.com/docs) and [API](https://example.com/api) for details.";

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text
                .replace("See", "查看")
                .replace("and", "和")
                .replace("for details.", "了解详情。");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);

        expect(result).toContain("[docs](https://example.com/docs)");
        expect(result).toContain("[API](https://example.com/api)");
        expect(result).not.toContain("https：//");
    });

    it("should preserve links in list items", async () => {
        const source = `- Visit [GitHub](https://github.com) for code
- Check [Docs](https://docs.example.com) for help`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines[0]).toContain("[[ZH]GitHub](https://github.com)");
        expect(lines[1]).toContain("[[ZH]Docs](https://docs.example.com)");
        expect(lines[0]).toMatch(/^- /);
        expect(lines[1]).toMatch(/^- /);
    });

    it("should not translate image-in-link (nested image inside link text)", async () => {
        const source = `[![Feature Requests](https://img.shields.io/github/issues/microsoft/vscode/feature-request.svg)](https://github.com/microsoft/vscode/issues?q=is%3Aopen+is%3Aissue+label%3Afeature-request+sort%3Areactions-%2B1-desc)`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);

        // The entire image-in-link should be preserved as-is, not translated
        expect(result).toContain("[![Feature Requests](https://img.shields.io/github/issues/microsoft/vscode/feature-request.svg)]");
        expect(result).toContain("(https://github.com/microsoft/vscode/issues?q=is%3Aopen+is%3Aissue+label%3Afeature-request+sort%3Areactions-%2B1-desc)");
        // Should NOT have corrupted URLs with full-width characters
        expect(result).not.toContain("！[");
        expect(result).not.toContain("（https");
        expect(result).not.toContain("https：//");
    });

    it("should not translate image-in-link mixed with regular text", async () => {
        const source = `Click [![Build Status](https://ci.example.com/badge.svg)](https://ci.example.com) for details.`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);

        // The image-in-link should be preserved
        expect(result).toContain("[![Build Status](https://ci.example.com/badge.svg)](https://ci.example.com)");
        // Surrounding text should be translated
        expect(result).toContain("[ZH]");
    });

    it("should preserve links in headings and blockquotes", async () => {
        const source = `## See [Guide](https://example.com/guide)

> Reference [RFC 7231](https://tools.ietf.org/html/rfc7231) for details.`;

        const mockTranslate = jest.fn().mockImplementation(async (text: string) => {
            return text.split("\n").map((line) => `[ZH]${line}`).join("\n");
        });

        const result = await translateMarkdownDocument(source, mockTranslate);
        const lines = result.split("\n");

        expect(lines[0]).toContain("[[ZH]Guide](https://example.com/guide)");
        expect(lines[0]).toMatch(/^## /);
        expect(lines[2]).toContain("[[ZH]RFC 7231](https://tools.ietf.org/html/rfc7231)");
        expect(lines[2]).toMatch(/^> /);
    });
});

// ── Inline reconstruction: cursor-based, no String.replace ───────────────
// Regression for upstream issue #309: a short translatable segment (":" or ".")
// used to replace the FIRST matching character in the line, which could sit
// inside a non-translatable href; "$&" / "$'" in a translation were also
// interpreted as replacement patterns.

describe("translateMarkdownDocument keeps non-translatable inline parts intact", () => {
    // Deterministic fake translator, applied per line: ASCII ":" and "."
    // become their full-width forms, any other text is upper-cased.
    const fakeTranslate = async (text: string): Promise<string> =>
        text
            .split("\n")
            .map((line) => (line === ":" ? "\uFF1A" : line === "." ? "\u3002" : line.toUpperCase()))
            .join("\n");

    it("does not touch the colon inside an HTML href when a lone ':' segment is translated", async () => {
        const source = 'Click <a href="vscode:mcp/install?x=1">here</a> to install, or use the gallery at [the marketplace](https://code.visualstudio.com/mcp):';

        const result = await translateMarkdownDocument(source, fakeTranslate);

        expect(result).toContain('<a href="vscode:mcp/install?x=1">');
        expect(result).toContain("](https://code.visualstudio.com/mcp)");
        expect(result.endsWith("\uFF1A")).toBe(true);
        expect(result).toContain("CLICK ");
    });

    it("does not touch the colon inside a Markdown link destination", async () => {
        const result = await translateMarkdownDocument("[t](http://x):", fakeTranslate);

        expect(result).toBe("[T](http://x)\uFF1A");
    });

    it("does not touch the dot inside an href when a lone '.' segment is translated", async () => {
        const source = 'Click <a href="https://cursor.com/en/install-mcp">here</a>.';

        const result = await translateMarkdownDocument(source, fakeTranslate);

        expect(result).toContain('<a href="https://cursor.com/en/install-mcp">');
        expect(result.endsWith("\u3002")).toBe(true);
    });

    it("does not touch the colon inside an href in a table cell", async () => {
        const source = '| Col |\n| --- |\n| <a href="vscode:x">: |';

        const result = await translateMarkdownDocument(source, fakeTranslate);

        expect(result.split("\n")[2]).toBe('| <a href="vscode:x">\uFF1A |');
    });

    it("does not touch the colon inside a link whose title uses single quotes", async () => {
        // The link suffix must be taken from the source, not rebuilt as `](href "title")`,
        // otherwise the cursor never moves past the destination.
        const result = await translateMarkdownDocument("[t](http://x 'ti'):", fakeTranslate);

        expect(result).toBe("[T](http://x 'ti')\uFF1A");
    });

    it("keeps '$&', \"$'\", '$`' and '$$' in a translation literal", async () => {
        const source = "Use `code` for the value here.";
        const translated = "costs $& and $' and $` and $$ end";

        const result = await translateMarkdownDocument(source, async (text) =>
            text.split("\n").map(() => translated).join("\n")
        );

        expect(result).toBe(`${translated}\`code\`${translated}`);
    });

    it("keeps '$&' literal in list items", async () => {
        const source = "- Run `npm test` before the release.";

        const result = await translateMarkdownDocument(source, async (text) =>
            text.split("\n").map(() => "$&").join("\n")
        );

        expect(result).toBe("- $&`npm test`$&");
    });

    it("keeps '$&' literal in bold-initial lines", async () => {
        // "**T**his ..." is stripped to "This ..." before parsing; the translated
        // first letter is re-wrapped in ** afterwards.
        const source = "**T**his uses `code` today.";

        const result = await translateMarkdownDocument(source, async (text) =>
            text.split("\n").map(() => "Tx $&").join("\n")
        );

        expect(result).toBe("**T**x $&`code`Tx $&");
    });

    // Regression: every non-translatable segment must be a verbatim slice of the
    // source (markers, URLs, autolinks, links whose text marked rewrites). Otherwise
    // reconstructInlineContent cannot locate it, its cursor stays behind, and a later
    // short segment such as ":" lands inside a URL or an HTML attribute.
    describe("non-translatable segments stay verbatim", () => {
        // Wraps every translated piece in <...> so untranslated text stays visible.
        const wrap = async (text: string): Promise<string> =>
            text.split("\n").map((line) => `<${line}>`).join("\n");

        it.each([
            ["underscore em followed by strong", "Use _this_ and **that** please", "<Use >_<this>_< and >**<that>**< please>"],
            ["strong, underscore em, strong", "**bold** then _it_ then **bold2** end", "**<bold>**< then >_<it>_< then >**<bold2>**< end>"],
            ["bare URL followed by brackets", "Docs: https://x.com (see [1]) done", "<Docs: >https://x.com< (see [1]) done>"],
            ["bare URL followed by a real link", "Visit https://a.com and [docs](https://b.com)", "<Visit >https://a.com< and >[<docs>](https://b.com)"],
            ["repeated identical code span and text", "a `x` a `x` a", "<a >`x`< a >`x`< a>"],
            ["repeated identical strong", "go **a** and **a** and a", "<go >**<a>**< and >**<a>**< and a>"],
            ["underscore em before an HTML href", '_a_ <a href="x:y">:</a>:', '_<a>_ <a href="x:y"><:></a><:>'],
            ["underscore strong before an HTML href", '__a__ <a href="x:y">:</a>:', '__<a>__ <a href="x:y"><:></a><:>'],
            ["angle-bracket autolink before an HTML href", '<https://a.com> <a href="vscode:x">:</a>', '<https://a.com> <a href="vscode:x"><:></a>'],
            ["email autolink before an HTML href", '<a@b.com> <a href="vscode:x">:</a>', '<a@b.com> <a href="vscode:x"><:></a>'],
            ["autolink with '&' before an HTML href", '<https://a.com?x=1&y=2> <a href="vscode:x">:</a>', '<https://a.com?x=1&y=2> <a href="vscode:x"><:></a>'],
            ["bare URL with '&' before an HTML href", 'Docs https://a.com?x=1&y=2 <a href="vscode:x">:</a>', '<Docs >https://a.com?x=1&y=2 <a href="vscode:x"><:></a>'],
            ["link whose text has an escaped bracket", "[a\\]b](http://x) <a href=\"v:x\">:</a>", "[a\\]b](http://x) <a href=\"v:x\"><:></a>"],
            ["escaped-bracket link whose text reappears in the title", "[a\\]b](http://x \"a]b\") tail: y", "[a\\]b](http://x \"a]b\")< tail: y>"],
            ["escaped-bracket link whose text reappears in the URL", "[a\\]b](a]b) tail: y", "[a\\]b](a]b)< tail: y>"],
            ["underscore em before a code span", "_a_ `b c` c", "_<a>_ `b c`< c>"],
        ])("keeps URLs and translates text after %s", async (_name, source, expected) => {
            expect(await translateMarkdownDocument(source, wrap)).toBe(expected);
        });
    });

});
