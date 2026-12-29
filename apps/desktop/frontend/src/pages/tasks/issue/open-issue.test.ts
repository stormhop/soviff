import { beforeEach, expect, it } from "vitest";
import { DEFAULT_APP_SETTINGS, useSettingsStore } from "../../../entities/settings/model/settings-store";
import type { Task } from "../data";
import { issueSeed, openIssue } from "./open-issue";

const space = (id: string, account: string) => ({ id, name: id, color: "blue", icon: "layers", accounts: { GitHub: account } });
const issue = (projectId: string, title: string) =>
  ({ provider: "GitHub", repo: "group/svc", number: 87, id: "#87", kind: "Issue", projectId, title }) as Task;
const place = (spaceId: string, projectId: string) => ({ provider: "GitHub", repo: "group/svc", number: 87, spaceId, projectId });
const connect = (home: string) =>
  useSettingsStore.setState({ settings: { ...DEFAULT_APP_SETTINGS, spaces: [space("home", home), space("work", "second")] } });

beforeEach(() => connect("first"));

it("keeps the same issue of two spaces apart", () => {
  openIssue(issue("atlas", "Home issue"), "home");
  openIssue(issue("beacon", "Work issue"), "work");
  expect(issueSeed(place("home", "atlas"))?.title).toBe("Home issue");
  expect(issueSeed(place("work", "beacon"))?.title).toBe("Work issue");
  expect(issueSeed(place("home", "beacon"))).toBeUndefined();
});

it("drops saved data after the account of the space changes", () => {
  openIssue(issue("atlas", "Home issue"), "home");
  connect("third");
  expect(issueSeed(place("home", "atlas"))).toBeUndefined();
});
