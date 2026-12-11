// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/markdown";

function dom(markdown: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = renderMarkdown(markdown);
  return div;
}

describe("renderMarkdown", () => {
  it("renders Markdown formatting, lists and tables", () => {
    const html = renderMarkdown("**bold** _it_\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>it</em>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<td>1</td>");
  });

  it("opens CLM links in a new tab without opener or referrer", () => {
    const url = "https://uatna11.springcm.com/atlas/documents/view?aid=29879&id=a68e5ded-f503-f011-a140-9440c98d8e91";
    const link = dom(`See [D-00009736](${url}).`).querySelector("a");
    expect(link?.getAttribute("href")).toBe(url);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.textContent).toBe("D-00009736");
  });

  it("keeps mailto links", () => {
    expect(dom("[mail](mailto:legal@example.com)").querySelector("a")?.getAttribute("href")).toBe("mailto:legal@example.com");
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "chrome://settings", "/relative"])(
    "drops unsafe link target %s",
    (href) => {
      const link = dom(`[click](${href})`).querySelector("a");
      expect(link?.hasAttribute("href") ?? false).toBe(false);
    },
  );

  it("shows raw HTML as text instead of rendering it", () => {
    const root = dom('Hi <script>alert(1)</script> <img src=x onerror="alert(1)"> <b onclick="x()">b</b>');
    expect(root.querySelector("script, img, b")).toBeNull();
    expect(root.textContent).toContain("<script>alert(1)</script>");
  });

  it("drops a raw HTML block", () => {
    const root = dom('<div onmouseover="alert(1)">\n<iframe src="https://evil.example"></iframe>\n</div>');
    expect(root.querySelector("div, iframe")).toBeNull();
  });

  it("does not load images: they become plain links", () => {
    const root = dom("![tracker](https://evil.example/pixel.png)");
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://evil.example/pixel.png");
  });

  it("strips event handler and style attributes the model cannot add anyway", () => {
    const html = renderMarkdown('[x](https://example.com "t")');
    expect(html).not.toMatch(/on\w+=/i);
    expect(html).not.toContain("style=");
  });
});
