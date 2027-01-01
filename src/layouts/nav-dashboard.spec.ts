import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The dashboard is the first menu item, and is listed once.
const sidebar = readFileSync(resolve(__dirname, "./SidebarNav.vue"), "utf8");

describe("side menu dashboard link", () => {
  it("comes before Income and appears once", () => {
    expect(sidebar.indexOf('title: "Dashboard"')).toBeLessThan(sidebar.indexOf('title: "Income"'));
    expect(sidebar.match(/title: "Dashboard"/g)).toHaveLength(1);
  });

  it("is also where the FIREKaro name goes", () => {
    expect(sidebar).toMatch(/<router-link :to="DASHBOARD_PATH" class="brand/);
  });
});
