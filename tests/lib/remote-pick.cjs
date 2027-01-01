const top = (phone) => phone.locator("[role=dialog]").last();

async function pick(phone, field, option) {
  const count = await phone.locator("[role=dialog]").count();
  await phone.locator(`[data-field="${field}"]`).last().click();
  await top(phone).locator(`[data-option="${option}"]`).click();
  await phone.waitForFunction(
    (n) => document.querySelectorAll("[role=dialog]").length === n,
    count,
  );
}

async function closeSheet(phone) {
  await top(phone)
    .getByRole("button", { name: /^(Close|Закрыть)$/ })
    .click();
}

module.exports = { pick, closeSheet };
