const dialog = document.querySelector('#note-font-dialog');
const input = dialog.querySelector('#note-font-name');
const custom = dialog.querySelector('#note-font-custom');
const families = dialog.querySelector('#note-font-families');
const help = dialog.querySelector('#note-font-help');
const list = dialog.querySelector('#note-font-list');
const preview = dialog.querySelector('#note-font-preview');
const cancelButton = dialog.querySelector('[value="cancel"]');
const saveButton = dialog.querySelector('[value="save"]');
const systemChoices = [
  ['', 'System default', '跟随系统'],
  ['sans-serif', 'Sans serif', '无衬线'],
  ['serif', 'Serif', '衬线'],
  ['monospace', 'Monospace', '等宽'],
];
const systemFamilies = new Set(systemChoices.map(([family]) => family));
const optionValue = family => `family:${family}`;
const useCustom = () => families.value === 'custom';

export function normalizeNoteFont(value) {
  if (typeof value !== 'string') return '';
  const family = value.trim();
  return family.length <= input.maxLength && !/[\x00-\x1f\x7f]/.test(family) ? family : '';
}

export function noteFontStack(family) {
  const selected = systemFamilies.has(family) ? family : JSON.stringify(family);
  return family ? `${selected}, system-ui, sans-serif` : 'system-ui, sans-serif';
}

function selectedFamily() {
  return useCustom() ? normalizeNoteFont(input.value) : families.value.slice('family:'.length);
}

function updatePreview() {
  custom.hidden = !useCustom();
  input.setCustomValidity('');
  preview.style.fontFamily = noteFontStack(selectedFamily());
}

input.addEventListener('input', updatePreview);
families.addEventListener('change', updatePreview);

export function chooseNoteFont(family, text, save) {
  if (dialog.open) return;
  dialog.querySelector('h2').textContent = text('Sticky note font', '便签字体');
  dialog.querySelector('[for="note-font-families"]').textContent = text('Font', '字体');
  dialog.querySelector('[for="note-font-name"]').textContent = text('Installed font family name', '已安装的字体名称');
  help.textContent = text('Missing fonts or characters use the system font.', '字体不可用或缺字时，会使用系统字体。');
  const customOption = new Option(text('Enter a font name…', '输入字体名称…'), 'custom');
  families.replaceChildren(
    ...systemChoices.map(([name, en, zh]) => new Option(text(en, zh), optionValue(name))),
    customOption,
  );
  list.textContent = text('Show installed fonts', '显示已安装字体');
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  list.hidden = typeof window.queryLocalFonts !== 'function' || policy?.allowsFeature('local-fonts') === false;
  preview.textContent = 'Aa Bb 123 · 便签预览';
  cancelButton.textContent = text('Cancel', '取消');
  saveButton.textContent = text('Save', '保存');
  const isSystem = systemFamilies.has(family);
  families.value = isSystem ? optionValue(family) : 'custom';
  input.value = isSystem ? '' : family;
  updatePreview();
  dialog.showModal();

  list.onclick = async () => {
    list.disabled = true;
    try {
      const fonts = await window.queryLocalFonts();
      if (dialog.open && customOption.isConnected) {
        const names = [...new Set(fonts.map(font => normalizeNoteFont(font.family))
          .filter(name => !systemFamilies.has(name)))];
        if (!names.length) throw new Error('No installed fonts were returned');
        const group = document.createElement('optgroup');
        group.label = text('Installed fonts', '已安装的字体');
        group.append(...names.sort((a, b) => a.localeCompare(b)).map(name => new Option(name, optionValue(name))));
        customOption.before(group);
        if (useCustom() && names.includes(input.value)) families.value = optionValue(input.value);
        list.hidden = true;
        updatePreview();
        families.focus();
      }
    } catch {
      if (dialog.open && customOption.isConnected) {
        help.textContent = text('Could not list installed fonts. You can still enter a font name.', '无法读取已安装的字体，仍可手动输入字体名称。');
      }
    } finally {
      list.disabled = false;
    }
  };
  cancelButton.onclick = () => dialog.close();
  saveButton.onclick = () => {
    const selected = selectedFamily();
    if (useCustom() && !selected) {
      input.setCustomValidity(text('Enter a valid font family name.', '请输入有效的字体名称。'));
      input.reportValidity();
      return;
    }
    dialog.close();
    save(selected);
  };
}
