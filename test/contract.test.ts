import { describe, expect, it } from "vitest";
import { contractIdFromUrl, isClmUrl } from "../src/contract";

const ID = "a68e5ded-f503-f011-a140-9440c98d8e91";
const VIEW = "https://uatna11.springcm.com/atlas/documents/view";

describe("contractIdFromUrl", () => {
  it("reads the id of a contract page", () => {
    expect(contractIdFromUrl(`${VIEW}?aid=29879&id=${ID}`)).toBe(ID);
  });

  it("ignores parameter order, a trailing slash and a fragment", () => {
    expect(contractIdFromUrl(`${VIEW}/?id=${ID}&aid=29879#notes`)).toBe(ID);
  });

  it("lower-cases an upper-case id", () => {
    expect(contractIdFromUrl(`${VIEW}?aid=29879&id=${ID.toUpperCase()}`)).toBe(ID);
  });

  it.each([
    ["a folder", "https://uatna11.springcm.com/atlas/documents/folder?aid=29879&ffid=abc"],
    ["search", "https://uatna11.springcm.com/atlas/search?aid=29879&q=acme"],
    ["workflows", "https://uatna11.springcm.com/atlas/workflow/list?aid=29879"],
    ["the home page", "https://uatna11.springcm.com/"],
    ["a view page without id", `${VIEW}?aid=29879`],
    ["an id on another CLM page", `https://uatna11.springcm.com/atlas/documents/folder?aid=29879&id=${ID}`],
  ])("returns null on %s", (_name, url) => {
    expect(contractIdFromUrl(url)).toBeNull();
  });

  it.each([
    ["another host", `https://na11.springcm.com/atlas/documents/view?aid=29879&id=${ID}`],
    ["a look-alike host", `https://uatna11.springcm.com.evil.example/atlas/documents/view?id=${ID}`],
    ["http instead of https", `http://uatna11.springcm.com/atlas/documents/view?id=${ID}`],
    ["another port", `https://uatna11.springcm.com:8443/atlas/documents/view?id=${ID}`],
    ["a different site", `https://example.com/atlas/documents/view?id=${ID}`],
  ])("returns null on %s", (_name, url) => {
    expect(contractIdFromUrl(url)).toBeNull();
  });

  it.each([
    ["an empty id", `${VIEW}?id=`],
    ["a short id", `${VIEW}?id=a68e5ded-f503-f011-a140`],
    ["non-hex characters", `${VIEW}?id=z68e5ded-f503-f011-a140-9440c98d8e91`],
    ["an id without dashes", `${VIEW}?id=a68e5dedf503f011a1409440c98d8e91`],
    ["script in the id", `${VIEW}?id=${encodeURIComponent("<script>alert(1)</script>")}`],
    ["two ids", `${VIEW}?id=${ID}&id=0f4c1b2a-7d3e-4c55-9a61-2b8e5c7d9f10`],
    ["trailing junk", `${VIEW}?id=${ID}x`],
  ])("returns null for %s", (_name, url) => {
    expect(contractIdFromUrl(url)).toBeNull();
  });

  it.each([undefined, null, "", "not a url", "chrome://extensions"])("returns null for %j", (url) => {
    expect(contractIdFromUrl(url)).toBeNull();
  });
});

describe("isClmUrl", () => {
  it("accepts any CLM page", () => {
    expect(isClmUrl("https://uatna11.springcm.com/atlas/search")).toBe(true);
    expect(isClmUrl(`${VIEW}?id=${ID}`)).toBe(true);
  });

  it("rejects other hosts and bad input", () => {
    expect(isClmUrl("https://uatna11.springcm.com.evil.example/")).toBe(false);
    expect(isClmUrl("http://uatna11.springcm.com/")).toBe(false);
    expect(isClmUrl(undefined)).toBe(false);
    expect(isClmUrl("nonsense")).toBe(false);
  });
});
