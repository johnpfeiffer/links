// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { Tag } from "../models/tag";
import LabelPage from "./LabelPage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const links = [
  { id: "1", name: "AI essay", url: "https://example.com/ai", keywords: [Tag.fromLabel("AI")] },
  { id: "2", name: "Podcast", url: "https://example.com/podcast", keywords: [Tag.fromLabel("Podcast")] },
];

async function renderPage() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([{
    id: "root",
    loader: () => ({ links }),
    element: <Outlet />,
    children: [{ path: ":app/_label", element: <LabelPage /> }],
  }], { initialEntries: ["/links/_label"] });
  await act(async () => root.render(<RouterProvider router={router} />));
  return {
    container,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("unlisted Labeller page", () => {
  it("accepts a JSON Link and shows scores from the generic Decisions API", async () => {
    const fetcher = vi.fn(async (_url, init) => {
      const request = JSON.parse(init.body);
      return Response.json({
        model: "typesafe/jev-1.13",
        answers: Object.fromEntries(Object.keys(request.questions).map((id) => [id, {
          type: "score", score: 2.5, confidence: 0.8,
          probabilities: { "0": 0, "1": 0, "2": 0.5, "3": 0.5 },
        }])),
      });
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetcher;
    const { container, cleanup } = await renderPage();

    const input = container.querySelector("textarea");
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
    await act(async () => {
      setter.call(input, JSON.stringify({
        name: "AI leadership interview", url: "https://example.com/interview", keywords: ["AI"],
      }));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = Array.from(container.querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("Score tags"));
    expect(button).toBeDefined();
    await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));

    expect(fetcher).toHaveBeenCalledWith("/api/decisions", expect.objectContaining({ method: "POST" }));
    expect(container.textContent).toContain("Scored 2 tags");
    expect(container.textContent).toContain("AI");
    expect(container.textContent).toContain("Podcast");
    expect(container.textContent).toContain("2.50");

    await cleanup();
    globalThis.fetch = originalFetch;
  });
});
