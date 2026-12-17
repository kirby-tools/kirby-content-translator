import type { TranslationUnit } from "../../../src/panel/translation/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { AIStrategy } from "../../../src/panel/translation/strategies/ai";

const mockStreamText = vi.fn();

vi.mock("../../../src/panel/utils/copilot", () => ({
  resolveCopilot: vi.fn(() => ({
    apiVersion: 2,
    streamText: mockStreamText,
  })),
}));

// eslint-disable-next-line test/prefer-lowercase-title
describe("AIStrategy", () => {
  const defaultOptions = {
    targetLanguage: { code: "de", name: "German" },
    kirbyTags: {},
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("result order", () => {
    it("returns translated texts in order", async () => {
      mockStreamText.mockResolvedValueOnce({
        output: Promise.resolve({ text1: "Hallo", text2: "Welt" }),
      });

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [
        { text: "Hello", fieldKey: "title" },
        { text: "World", fieldKey: "body" },
      ];

      const results = await strategy.execute(units, defaultOptions);

      expect(results).toEqual(["Hallo", "Welt"]);
    });
  });

  describe("userPrompt", () => {
    it("hands each text to the model under its own key, with its field and both locales", async () => {
      mockStreamText.mockResolvedValueOnce({
        output: Promise.resolve({ text1: "Réserver", text2: "Livres" }),
      });

      await new AIStrategy().execute(
        [
          { text: "Book", fieldKey: "cta.button" },
          { text: "Books", fieldKey: "shelf.category" },
        ],
        {
          sourceLanguage: { code: "en", name: "English" },
          targetLanguage: {
            code: "fr",
            name: "Français",
            locale: { 1: "en_US.utf-8", 6: "fr_CA.utf-8" },
          },
        },
      );

      const { userPrompt, outputSchema } = mockStreamText.mock.calls[0]![0];
      const [request, texts] = userPrompt.split("\n\n");

      expect(request).toContain("from English (en) to Français (fr_CA)");
      expect(JSON.parse(texts)).toEqual({
        text1: { field: "cta.button", text: "Book" },
        text2: { field: "shelf.category", text: "Books" },
      });
      expect(
        z.safeParse(outputSchema, { text1: "Réserver", text2: "Livres" })
          .success,
      ).toBe(true);
    });

    it("includes source language when provided", async () => {
      mockStreamText.mockResolvedValueOnce({
        output: Promise.resolve({ text1: "Test" }),
      });

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [{ text: "Test", fieldKey: "title" }];

      await strategy.execute(units, {
        ...defaultOptions,
        sourceLanguage: { code: "en", name: "English" },
      });

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({
          userPrompt: expect.stringContaining("from English"),
        }),
      );
    });
  });

  describe("chunking", () => {
    it("splits large content into multiple chunks", async () => {
      // Create text that exceeds maximum character limit (100k).
      const largeText = "x".repeat(60000);
      mockStreamText
        .mockResolvedValueOnce({
          output: Promise.resolve({ text1: "A" }),
        })
        .mockResolvedValueOnce({
          output: Promise.resolve({ text1: "B" }),
        });

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [
        { text: largeText, fieldKey: "a" },
        { text: largeText, fieldKey: "b" },
      ];

      const results = await strategy.execute(units, defaultOptions);

      expect(mockStreamText).toHaveBeenCalledTimes(2);
      expect(results).toEqual(["A", "B"]);
    });
  });

  describe("chunk failures", () => {
    it("throws when every chunk fails", async () => {
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      mockStreamText.mockRejectedValueOnce(new Error("API Error"));

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [
        { text: "Hello", fieldKey: "title" },
        { text: "World", fieldKey: "body" },
      ];

      await expect(strategy.execute(units, defaultOptions)).rejects.toThrow(
        /API Error/,
      );
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it("reports the chunk error as the reason while the others succeed", async () => {
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const largeText = "x".repeat(60000);
      mockStreamText
        .mockRejectedValueOnce(new Error("First chunk failed"))
        .mockResolvedValueOnce({
          output: Promise.resolve({ text1: "Success" }),
        });

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [
        { text: largeText, fieldKey: "a" },
        { text: largeText, fieldKey: "b" },
      ];

      const results = await strategy.execute(units, defaultOptions);

      expect(results[0]).toEqual({ reason: "First chunk failed" });
      expect(results[1]).toBe("Success");
      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe("unusable responses", () => {
    it("names the provider answer in the error when every translation is blank", async () => {
      const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockStreamText.mockResolvedValueOnce({
        output: Promise.resolve({ text1: "", text2: " " }),
      });

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [
        { text: "Hello", fieldKey: "a" },
        { text: "World", fieldKey: "b" },
      ];

      await expect(strategy.execute(units, defaultOptions)).rejects.toThrow(
        "the provider answered, but all 2 translations were unusable",
      );
      consoleSpy.mockRestore();
    });
  });

  describe("copilot seam", () => {
    it("passes an output schema across the seam", async () => {
      mockStreamText.mockResolvedValueOnce({
        output: Promise.resolve({ text1: "Hallo" }),
      });

      const strategy = new AIStrategy();
      await strategy.execute([{ text: "Hello", fieldKey: "title" }], {
        ...defaultOptions,
      });

      expect(mockStreamText).toHaveBeenCalledWith(
        expect.objectContaining({ outputSchema: expect.anything() }),
      );
    });

    it("throws when Copilot is missing", async () => {
      const { resolveCopilot } =
        await import("../../../src/panel/utils/copilot");
      vi.mocked(resolveCopilot).mockReturnValueOnce(undefined);

      const strategy = new AIStrategy();
      const units: TranslationUnit[] = [{ text: "Test", fieldKey: "title" }];

      await expect(strategy.execute(units, defaultOptions)).rejects.toThrow(
        "Kirby Copilot plugin is required",
      );
    });

    it("throws when the installed Copilot predates the versioned seam", async () => {
      const { resolveCopilot } =
        await import("../../../src/panel/utils/copilot");
      vi.mocked(resolveCopilot).mockReturnValueOnce({
        streamText: mockStreamText,
      } as never);

      const strategy = new AIStrategy();

      await expect(
        strategy.execute([{ text: "Test", fieldKey: "title" }], defaultOptions),
      ).rejects.toThrow("update the Kirby Copilot plugin");
    });
  });
});
