import { describe, expect, it } from "vitest";
import { ContractSelection, Conversation, toolStatusLabel } from "../src/conversation";

const A = "a68e5ded-f503-f011-a140-9440c98d8e91";
const B = "0f4c1b2a-7d3e-4c55-9a61-2b8e5c7d9f10";

describe("Conversation", () => {
  it("sends the whole conversation, oldest first, with the contract", () => {
    const conversation = new Conversation();
    expect(conversation.ask("When does this contract expire?", A)).toEqual({
      messages: [{ role: "user", content: "When does this contract expire?" }],
      contract: A,
    });
    conversation.finish("On 31 March 2027.");
    expect(conversation.ask("And does it renew automatically?", null)).toEqual({
      messages: [
        { role: "user", content: "When does this contract expire?" },
        { role: "assistant", content: "On 31 March 2027." },
        { role: "user", content: "And does it renew automatically?" },
      ],
      contract: null,
    });
  });

  it("drops a question that got no answer, so roles keep alternating", () => {
    const conversation = new Conversation();
    conversation.ask("First", null);
    conversation.finish("");
    expect(conversation.ask("Second", null).messages).toEqual([{ role: "user", content: "Second" }]);
  });

  it("keeps a partial answer after stopping", () => {
    const conversation = new Conversation();
    conversation.ask("Q", null);
    conversation.finish("Partial");
    expect(conversation.messages).toHaveLength(2);
  });

  it("returns a copy, so later turns do not change a sent request", () => {
    const conversation = new Conversation();
    const request = conversation.ask("Q", null);
    conversation.finish("A");
    expect(request.messages).toHaveLength(1);
  });

  it("clears", () => {
    const conversation = new Conversation();
    conversation.ask("Q", null);
    conversation.clear();
    expect(conversation.messages).toEqual([]);
  });
});

describe("ContractSelection", () => {
  it("has no chip and targets all contracts when no contract is open", () => {
    const selection = new ContractSelection();
    selection.setOpen(null);
    expect(selection.chipLabel).toBeNull();
    expect(selection.target).toBeNull();
  });

  it("shows 'This contract' until the D-number is known", () => {
    const selection = new ContractSelection();
    selection.setOpen(A);
    expect(selection.chipLabel).toBe("This contract");
    expect(selection.target).toBe(A);
    selection.learn(A, "D-00009736");
    expect(selection.chipLabel).toBe("Asking about D-00009736");
  });

  it("asks about all contracts after the chip is cleared", () => {
    const selection = new ContractSelection();
    selection.setOpen(A);
    selection.dismiss();
    expect(selection.chipLabel).toBeNull();
    expect(selection.target).toBeNull();
    // Same contract still open (e.g. a re-query of the tab): stays dismissed.
    expect(selection.setOpen(A)).toBe(false);
    expect(selection.target).toBeNull();
  });

  it("shows the chip again when another contract is opened", () => {
    const selection = new ContractSelection();
    selection.setOpen(A);
    selection.dismiss();
    expect(selection.setOpen(B)).toBe(true);
    expect(selection.target).toBe(B);
    expect(selection.chipLabel).toBe("This contract");
  });

  it("follows navigation to a non-contract page", () => {
    const selection = new ContractSelection();
    selection.setOpen(A);
    selection.setOpen(null);
    expect(selection.target).toBeNull();
    expect(selection.chipLabel).toBeNull();
  });
});

describe("toolStatusLabel", () => {
  it("names known tools and falls back for unknown ones", () => {
    expect(toolStatusLabel("get_contract")).toBe("Looking up the contract…");
    expect(toolStatusLabel("find_clauses")).toBe("Looking things up (find clauses)…");
  });
});
