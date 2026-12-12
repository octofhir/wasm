try {
  const theme = localStorage.getItem("octo-theme");
  if (["light", "dark"].includes(theme)) document.documentElement.dataset.theme = theme;
} catch {}
