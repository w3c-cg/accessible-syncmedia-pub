// Video display controls. Each slider sets a CSS custom property that style.css uses;
// "Outline the video" sets a class. Nothing is saved.
{
  const sliders = [...document.querySelectorAll('.display input[data-property]')];
  const outline = document.getElementById('display-outline');
  const applyOutline = () => document.documentElement.classList.toggle('outlined', outline.checked);
  outline.addEventListener('change', applyOutline);

  function apply(slider) {
    document.documentElement.style.setProperty(slider.dataset.property, slider.value);
    slider.nextElementSibling.textContent = `${Math.round(slider.value * 100)}%`;
  }

  for (const slider of sliders) {
    slider.addEventListener('input', () => apply(slider));
    apply(slider);
  }

  document.getElementById('display-reset').addEventListener('click', () => {
    for (const slider of sliders) {
      slider.value = slider.defaultValue;
      apply(slider);
    }
    outline.checked = false;
    applyOutline();
  });
}
