import { expect, test } from "@playwright/test";

test("pricing toggle switches USD and INR", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Answers from your own website." })).toBeVisible();
  await expect(page.getByTestId("pricing-amount-starter")).toHaveText("$19");
  await page.getByTestId("pricing-currency-inr").click();
  await expect(page.getByTestId("pricing-amount-starter")).toHaveText("₹999");
  await page.getByTestId("pricing-currency-usd").click();
  await expect(page.getByTestId("pricing-amount-starter")).toHaveText("$19");
});
