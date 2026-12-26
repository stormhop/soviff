import { expect, it } from "vitest";
import { username } from "./filters";
import { userOptions, type Suggestion } from "./user-search";

it("normalizes the optional @ prefix without changing the login", () => {
  expect(username("  @Loba.dev  ")).toBe("Loba.dev");
  expect(username("Лоба")).toBe("Лоба");
  expect(username(" @ ")).toBe("");
});

it("merges directory users without moving the active local row or losing a known photo", () => {
  const local: Suggestion[] = [
    ["alice", { name: "Alice", url: "https://gitlab.example.test/p/app/-/merge_requests/1" }],
    ["Sam", { name: "", url: "https://gitlab.example.test/p/app/-/merge_requests/2", avatar: "/sam.png" }],
  ];
  const options = userOptions(local, {
    host: "gitlab.example.test",
    users: [
      { username: "sam", name: "Sam Rivera" },
      { username: "bob", name: "Bob", avatarUrl: "/bob.jpg" },
    ],
  });
  expect(options).toEqual([
    local[0],
    ["sam", { name: "Sam Rivera", avatar: "/sam.png", url: "https://gitlab.example.test" }],
    ["bob", { name: "Bob", avatar: "/bob.jpg", url: "https://gitlab.example.test" }],
  ]);
  expect(userOptions(local)).toEqual(local);
  expect(local[1][0]).toBe("Sam");
});
