import type { KirbyFieldProps } from "kirby-types";
import { describe, expect, it } from "vitest";
import { collectTranslations } from "../../../src/panel/translation/collector";
import {
  blocksField,
  field,
  layoutField,
  objectField,
  structureField,
} from "../utils";

describe("collectTranslations", () => {
  const defaultOptions = {
    fieldTypes: [
      "text",
      "textarea",
      "writer",
      "list",
      "tags",
      "blocks",
      "layout",
      "structure",
      "object",
      "entries",
      "markdown",
      "table",
    ] as const,
    fields: {} as Record<string, KirbyFieldProps>,
    kirbyTags: { types: ["link"], attributes: {} },
  };

  describe("field collection", () => {
    it("collects text, writer, and list fields", () => {
      const content = { title: "Hello", body: "World", items: "List" };
      const fields = {
        title: field({ type: "text", name: "text" }),
        body: field({ type: "writer", name: "writer" }),
        items: field({ type: "list", name: "list" }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(3);
      expect(translations.map((t) => t.unit.text)).toEqual([
        "Hello",
        "World",
        "List",
      ]);
    });

    it("expands textarea fields into units with KirbyTag protection", () => {
      const content = { intro: "Visit (link: /a text: site)" };
      const fields = {
        intro: field({ type: "textarea", name: "textarea" }),
      };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
        kirbyTags: { types: ["link"], attributes: { link: ["text"] } },
      });

      expect(translations).toHaveLength(2);
      expect(translations.map((t) => t.unit.text)).toContain("site");

      translations[0]!.apply(translations[0]!.unit.text);
      translations[1]!.apply("Seite");
      for (const finalize of finalizers) finalize();

      expect(content.intro).toBe("Visit (link: /a text: Seite)");
    });

    it("protects markdown fields when no kirbyTags config is provided", () => {
      const content = { description: "Hello (link: /a text: world)!" };
      const fields = {
        description: field({ type: "markdown", name: "markdown" }),
      };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).not.toContain("link");

      translations[0]!.apply(
        translations[0]!.unit.text.replace("Hello", "Hallo"),
      );
      for (const finalize of finalizers) finalize();

      expect(content.description).toBe("Hallo (link: /a text: world)!");
    });

    it("collects tags with joined text", () => {
      const content = { colors: ["Red", "Green", "Blue"] };
      const fields = { colors: field({ type: "tags", name: "tags" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Red | Green | Blue");
    });

    it("collects table cells individually", () => {
      const content = {
        table: [
          ["A", "B"],
          ["C", "D"],
        ],
      };
      const fields = { table: field({ type: "table", name: "table" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(4);
      expect(translations.map((t) => t.unit.text)).toEqual([
        "A",
        "B",
        "C",
        "D",
      ]);
    });
  });

  // eslint-disable-next-line test/prefer-lowercase-title
  describe("YAML table serialization", () => {
    it("round-trips an untranslated YAML table back to the same YAML", () => {
      const yamlTable = "-\n  - A\n  - B";
      const content = { table: yamlTable };
      const fields = { table: field({ type: "table", name: "table" }) };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(2);

      translations[0]!.apply(translations[0]!.unit.text);
      translations[1]!.apply(translations[1]!.unit.text);
      for (const finalize of finalizers) finalize();

      expect(typeof content.table).toBe("string");
      expect(content.table).toBe(yamlTable);
    });

    it("serializes translations back to YAML format", () => {
      const yamlTable = "-\n  - A\n  - B";
      const content = { table: yamlTable };
      const fields = { table: field({ type: "table", name: "table" }) };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      translations[0]!.apply("X");
      translations[1]!.apply("Y");

      finalizers[0]!();

      expect(content.table).toBe("-\n  - X\n  - Y");
    });

    it("re-encodes every row of a multi-row YAML table", () => {
      const yamlTable = "-\n  - A\n  - B\n-\n  - C\n  - D";
      const content = { table: yamlTable };
      const fields = { table: field({ type: "table", name: "table" }) };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      translations[0]!.apply("1");
      translations[1]!.apply("2");
      translations[2]!.apply("3");
      translations[3]!.apply("4");
      finalizers[0]!();

      expect(content.table).toBe('-\n  - "1"\n  - "2"\n-\n  - "3"\n  - "4"');
    });
  });

  describe("nested structures", () => {
    it("traverses structure fields recursively", () => {
      const content = {
        items: [{ label: "One" }, { label: "Two" }],
      };
      const fields = {
        items: structureField("items", {
          label: field({ type: "text", name: "label" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(2);
      expect(translations.map((t) => t.unit.text)).toEqual(["One", "Two"]);
    });

    it("traverses object fields recursively", () => {
      const content = { meta: { title: "Nested" } };
      const fields = {
        meta: objectField("meta", {
          title: field({ type: "text", name: "title" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Nested");
    });

    it("translates the entries of an entries field whose entry field is text", () => {
      const content = {
        highlights: ["Fast", "Small"],
        links: ["https://example.com"],
      };
      const fields = {
        highlights: field({
          type: "entries",
          name: "highlights",
          field: field({ type: "text", name: "0" }),
        }),
        links: field({
          type: "entries",
          name: "links",
          field: field({ type: "url", name: "0" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations.map((t) => t.unit.text)).toEqual(["Fast", "Small"]);

      translations[0]!.apply("Schnell");
      translations[1]!.apply("Klein");

      expect(content.highlights).toEqual(["Schnell", "Klein"]);
    });

    it("skips an entries field whose entry field type is not in fieldTypes", () => {
      const content = { highlights: ["Fast", "Small"] };
      const fields = {
        highlights: field({
          type: "entries",
          name: "highlights",
          field: field({ type: "text", name: "0" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fieldTypes: ["entries"],
        fields,
      });

      expect(translations).toHaveLength(0);
    });

    it("translates table cells inside block content", () => {
      const content = {
        blocks: [
          {
            id: "1",
            type: "table",
            isHidden: false,
            content: {
              table: [
                ["A", "B"],
                ["C", "D"],
              ],
              caption: "Caption",
            },
          },
        ],
      };
      const fields = {
        blocks: blocksField("blocks", {
          table: {
            table: field({ type: "table", name: "table" }),
            caption: field({ type: "writer", name: "caption" }),
          },
        }),
      };

      const { translations, finalizers } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(5);
      expect(translations.map((t) => t.unit.text)).toEqual([
        "A",
        "B",
        "C",
        "D",
        "Caption",
      ]);

      const replacements = ["1", "2", "3", "4", "Untertitel"];
      for (const [i, t] of translations.entries()) t.apply(replacements[i]!);
      for (const finalize of finalizers) finalize();

      expect(content.blocks[0]!.content.table).toEqual([
        ["1", "2"],
        ["3", "4"],
      ]);
      expect(content.blocks[0]!.content.caption).toBe("Untertitel");
    });

    it("traverses blocks fields recursively", () => {
      const content = {
        blocks: [
          {
            id: "1",
            type: "heading",
            isHidden: false,
            content: { text: "Title" },
          },
          { id: "2", type: "text", isHidden: false, content: { body: "Body" } },
        ],
      };
      const fields = {
        blocks: blocksField("blocks", {
          heading: { text: field({ type: "text", name: "text" }) },
          text: { body: field({ type: "text", name: "body" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(2);
      expect(translations.map((t) => t.unit.text)).toEqual(["Title", "Body"]);
    });

    it("skips hidden blocks", () => {
      const content = {
        blocks: [
          {
            id: "1",
            type: "text",
            isHidden: true,
            content: { text: "Hidden" },
          },
          {
            id: "2",
            type: "text",
            isHidden: false,
            content: { text: "Visible" },
          },
        ],
      };
      const fields = {
        blocks: blocksField("blocks", {
          text: { text: field({ type: "text", name: "text" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Visible");
    });

    it("skips `code` blocks", () => {
      const content = {
        blocks: [
          {
            id: "1",
            type: "code",
            isHidden: false,
            content: { code: 'echo "Hello";', language: "php" },
          },
          {
            id: "2",
            type: "text",
            isHidden: false,
            content: { text: "Visible" },
          },
        ],
      };
      const fields = {
        blocks: blocksField("blocks", {
          code: { code: field({ type: "textarea", name: "code" }) },
          text: { text: field({ type: "text", name: "text" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Visible");
    });

    it("skips blocks with unknown fieldset type", () => {
      const content = {
        blocks: [
          {
            id: "1",
            type: "unknown",
            isHidden: false,
            content: { text: "Unknown" },
          },
          {
            id: "2",
            type: "text",
            isHidden: false,
            content: { text: "Known" },
          },
        ],
      };
      const fields = {
        blocks: blocksField("blocks", {
          text: { text: field({ type: "text", name: "text" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Known");
    });

    it("traverses layout columns recursively", () => {
      const content = {
        layout: [
          {
            columns: [
              {
                blocks: [
                  {
                    id: "1",
                    type: "text",
                    isHidden: false,
                    content: { body: "Column" },
                  },
                ],
              },
            ],
          },
        ],
      };
      const fields = {
        layout: layoutField("layout", {
          text: { body: field({ type: "text", name: "body" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Column");
    });

    it("skips layout entries without columns or blocks", () => {
      const content = {
        layout: [
          {},
          { columns: [{}] },
          {
            columns: [
              {
                blocks: [
                  {
                    id: "1",
                    type: "text",
                    isHidden: false,
                    content: { body: "Valid" },
                  },
                ],
              },
            ],
          },
        ],
      };
      const fields = {
        layout: layoutField("layout", {
          text: { body: field({ type: "text", name: "body" }) },
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Valid");
    });
  });

  describe("field filtering", () => {
    it("skips fields with translate: false", () => {
      const content = { title: "Hello", slug: "hello" };
      const fields = {
        title: field({ type: "text", name: "text" }),
        slug: field({ type: "text", name: "text", translate: false }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Hello");
    });

    it("respects includeFields filter", () => {
      const content = { title: "Hello", subtitle: "World" };
      const fields = {
        title: field({ type: "text", name: "text" }),
        subtitle: field({ type: "text", name: "text" }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
        includeFields: ["title"],
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Hello");
    });

    it("respects excludeFields filter", () => {
      const content = { title: "Hello", subtitle: "World" };
      const fields = {
        title: field({ type: "text", name: "text" }),
        subtitle: field({ type: "text", name: "text" }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
        excludeFields: ["subtitle"],
      });

      expect(translations).toHaveLength(1);
      expect(translations[0]!.unit.text).toBe("Hello");
    });

    it("traverses structure inner fields when includeFields is set", () => {
      const content = {
        title: "Hello",
        items: [{ label: "One" }, { label: "Two" }],
      };
      const fields = {
        title: field({ type: "text", name: "text" }),
        items: structureField("items", {
          label: field({ type: "text", name: "label" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
        includeFields: ["items"],
      });

      expect(translations).toHaveLength(2);
      expect(translations.map((t) => t.unit.text)).toEqual(["One", "Two"]);
    });

    it("skips fields not in fieldTypes list", () => {
      const content = { title: "Hello" };
      const fields = { title: field({ type: "text", name: "text" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
        fieldTypes: ["textarea"],
      });

      expect(translations).toHaveLength(0);
    });

    it("skips fields without definition", () => {
      const content = { title: "Hello", unknown: "Value" };
      const fields = { title: field({ type: "text", name: "text" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(1);
    });
  });

  describe("value filtering", () => {
    it.each([
      { kind: "empty string", fieldType: "text", value: "" },
      { kind: "null value", fieldType: "text", value: null },
      { kind: "undefined value", fieldType: "text", value: undefined },
      { kind: "non-string value", fieldType: "text", value: 42 },
      { kind: "empty markdown", fieldType: "markdown", value: "" },
      { kind: "empty tags array", fieldType: "tags", value: [] },
      {
        kind: "empty table cells",
        fieldType: "table",
        value: [["", "  ", null]],
      },
    ])("skips $kind", ({ fieldType, value }) => {
      const content = { x: value };
      const fields = { x: field({ type: fieldType, name: fieldType }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations).toHaveLength(0);
    });

    it("emits numeric and URL values as units", () => {
      const content = { price: "45.67", url: "https://example.com" };
      const fields = {
        price: field({ type: "text", name: "text" }),
        url: field({ type: "text", name: "text" }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      expect(translations.map((t) => t.unit.text)).toEqual([
        "45.67",
        "https://example.com",
      ]);
    });
  });

  describe("apply", () => {
    it("applies translated text to original object", () => {
      const content = { title: "Hello" };
      const fields = { title: field({ type: "text", name: "text" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });
      translations[0]!.apply("Hallo");

      expect(content.title).toBe("Hallo");
    });

    it("splits translated tags back into array", () => {
      const content = { colors: ["Red", "Green"] };
      const fields = { colors: field({ type: "tags", name: "tags" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });
      translations[0]!.apply("Rot | Grün");

      expect(content.colors).toEqual(["Rot", "Grün"]);
    });

    it("applies translations to nested structure items", () => {
      const content = { items: [{ label: "One" }] };
      const fields = {
        items: structureField("items", {
          label: field({ type: "text", name: "label" }),
        }),
      };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });
      translations[0]!.apply("Eins");

      expect(content.items[0]!.label).toBe("Eins");
    });

    it("applies translations to table cells", () => {
      const content = {
        table: [
          ["A", "B"],
          ["C", "D"],
        ],
      };
      const fields = { table: field({ type: "table", name: "table" }) };

      const { translations } = collectTranslations(content, {
        ...defaultOptions,
        fields,
      });

      translations[0]!.apply("1");
      translations[1]!.apply("2");
      translations[2]!.apply("3");
      translations[3]!.apply("4");

      expect(content.table).toEqual([
        ["1", "2"],
        ["3", "4"],
      ]);
    });
  });
});
