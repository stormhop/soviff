const levels = {
  view: /^(View only|Только смотреть)$/,
  agents: /^(Work with agents|Работать с агентами)$/,
  full: /^(Full access|Полный доступ)$/,
};

async function chooseLevel(group, level) {
  const radio = group.getByRole("radio", { name: levels[level] });
  await radio.click();
  if (!(await radio.isChecked())) throw Error("Access level not selected");
}

async function customize(group, names = []) {
  await group
    .getByRole("button", { name: /Customize access|Настроить права/ })
    .click();
  for (const name of names) {
    const toggle = group.getByRole("switch", { name });
    if ((await toggle.getAttribute("aria-checked")) !== "false")
      throw Error("Grant is on by default: " + name);
    await toggle.click();
  }
}

module.exports = { chooseLevel, customize };
