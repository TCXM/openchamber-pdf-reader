const dialog = document.querySelector('#note-font-dialog');
const help = dialog.querySelector('#note-font-help');
const list = dialog.querySelector('#note-font-list');
const downloads = dialog.querySelector('#note-font-downloads');
const downloadHint = dialog.querySelector('#note-font-download-hint');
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
const recommendations = { latin: ['Lora'], chinese: ['LXGW WenKai Lite', 'LXGW WenKai'] };
const downloadableFonts = [
  {
    family: 'Lora',
    localNames: ['Lora-Regular', 'Lora Regular', 'Lora'],
    url: 'https://fonts.google.com/specimen/Lora',
  },
  {
    family: 'LXGW WenKai Lite',
    localNames: ['LXGWWenKaiLite-Regular', 'LXGW WenKai Lite', '霞鹜文楷 轻便版', '霞鶩文楷 輕便版'],
    url: 'https://github.com/lxgw/LxgwWenKai-Lite/releases',
  },
];
let installedFamilies;
const fields = [...dialog.querySelectorAll('[data-font-script]')].map((field, index) => ({
  script: field.dataset.fontScript,
  select: field.querySelector('select'),
  custom: field.querySelector('.note-font-custom'),
  input: field.querySelector('input'),
  labels: field.querySelectorAll('label'),
  preview: preview.children[index],
}));

function normalizeFamily(value) {
  if (typeof value !== 'string') return '';
  const family = value.trim();
  return family.length <= 128 && !/[\x00-\x1f\x7f]/.test(family) ? family : '';
}

export function normalizeNoteFonts(saved) {
  const legacy = typeof saved === 'string' ? saved : undefined;
  return { latin: normalizeFamily(legacy ?? saved?.latin), chinese: normalizeFamily(legacy ?? saved?.chinese) };
}

export function noteFontStack(family) {
  if (!family) return 'system-ui, sans-serif';
  const selected = systemFamilies.has(family) ? family : JSON.stringify(family);
  return `${selected}, system-ui, sans-serif`;
}

function selectedFamily({ select, input }) {
  return select.value === 'custom' ? normalizeFamily(input.value) : select.value.slice('family:'.length);
}

function updatePreview(field) {
  field.custom.hidden = field.select.value !== 'custom';
  field.input.setCustomValidity('');
  field.preview.style.fontFamily = noteFontStack(selectedFamily(field));
}

for (const field of fields) {
  field.input.addEventListener('input', () => updatePreview(field));
  field.select.addEventListener('change', () => updatePreview(field));
}

function showInstalledFamilies(names, text) {
  for (const field of fields) {
    const { select } = field;
    const choice = select.value;
    const family = selectedFamily(field);
    const presets = new Map([...select.options].map(option => [option.value, option]));
    const group = document.createElement('optgroup');
    group.label = text('Installed fonts', '已安装的字体');
    for (const name of names) {
      const value = optionValue(name);
      const option = presets.get(value) ?? new Option(name, value);
      option.textContent = name;
      group.append(option);
    }
    select.lastElementChild.before(group);
    select.value = names.includes(family) ? optionValue(family) : choice;
    updatePreview(field);
  }
}

async function canLoadLocalFont({ localNames }) {
  if (localNames.some(name => installedFamilies?.includes(name))) return true;
  try {
    const sources = localNames.map(name => `local(${JSON.stringify(name)})`).join(', ');
    await new FontFace('PDFReaderLocalFontProbe', sources).load();
    return true;
  } catch {
    // Sandboxed and privacy-restricted browsers can also reject installed faces.
    return false;
  }
}

export function chooseNoteFonts(current, text, save, openUrl) {
  if (dialog.open) return;
  dialog.querySelector('h2').textContent = text('Sticky note fonts', '便签字体');
  const installLabel = text('install separately', '需自行安装');
  for (const field of fields) {
    const { script, select, input, labels } = field;
    const family = current[script];
    labels[0].textContent = script === 'latin' ? text('English font', '英文字体') : text('Chinese font', '中文字体');
    labels[1].textContent = text('Installed font family name', '已安装的字体名称');
    select.replaceChildren(
      ...systemChoices.map(([name, en, zh]) => new Option(text(en, zh), optionValue(name))),
      ...recommendations[script].map(name => new Option(`${name} (${installLabel})`, optionValue(name))),
      new Option(text('Enter a font name…', '输入字体名称…'), 'custom'),
    );
    const listed = systemFamilies.has(family) || recommendations[script].includes(family);
    select.value = listed ? optionValue(family) : 'custom';
    input.value = listed ? '' : family;
    updatePreview(field);
  }
  list.textContent = text('Show installed fonts', '显示已安装字体');
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  const canListFonts = typeof window.queryLocalFonts === 'function' && policy?.allowsFeature('local-fonts') !== false;
  if (installedFamilies) showInstalledFamilies(installedFamilies, text);
  list.hidden = Boolean(installedFamilies) || !canListFonts;
  help.textContent = canListFonts
    ? text('Missing fonts or characters use the system font.', '字体不可用或缺字时，会使用系统字体。')
    : text(
      'This browser or OpenChamber cannot list device fonts here. Choose “Enter a font name…” to use an installed font.',
      '当前浏览器或 OpenChamber 无法列出设备字体。可以选择「输入字体名称…」使用已安装的字体。',
    );
  cancelButton.textContent = text('Cancel', '取消');
  saveButton.textContent = text('Save', '保存');
  dialog.showModal();

  const firstOption = fields[0].select.options[0];
  const stillOpen = () => dialog.open && firstOption.isConnected;
  const refreshDownloads = async () => {
    const available = await Promise.all(downloadableFonts.map(canLoadLocalFont));
    if (!stillOpen()) return;
    downloads.hidden = available.every(Boolean);
    downloadHint.textContent = text(
      'Could not confirm every recommended font. Download and install the ones you need, then reopen this menu to check again.',
      '未能确认所有推荐字体都可用。可按需下载并安装，再重新打开此菜单检查。',
    );
    for (const [index, font] of downloadableFonts.entries()) {
      const button = downloads.querySelector(`[data-download-font="${font.family}"]`);
      button.hidden = available[index];
      button.textContent = text(`Download ${font.family} ↗`, `下载 ${font.family} ↗`);
      button.onclick = () => {
        void openUrl(font.url).catch(() => {
          if (stillOpen()) downloadHint.textContent = text('Could not open the download page.', '无法打开字体下载页面。');
        });
      };
      if (!available[index]) continue;
      for (const { select } of fields) {
        const option = [...select.options].find(item => item.value === optionValue(font.family));
        if (option) option.textContent = font.family;
      }
    }
  };
  downloads.hidden = true;
  void refreshDownloads();
  list.onclick = async () => {
    list.disabled = true;
    try {
      const fonts = await window.queryLocalFonts();
      if (!stillOpen()) return;
      const names = [...new Set(fonts.map(font => normalizeFamily(font.family))
        .filter(name => !systemFamilies.has(name)))].sort((a, b) => a.localeCompare(b));
      if (!names.length) throw new Error('No installed fonts were returned');
      installedFamilies = names;
      showInstalledFamilies(names, text);
      void refreshDownloads();
      list.hidden = true;
      fields[0].select.focus();
    } catch {
      if (stillOpen()) {
        help.textContent = text('Could not list installed fonts. You can still enter a font name.', '无法读取已安装的字体，仍可手动输入字体名称。');
      }
    } finally {
      list.disabled = false;
    }
  };
  cancelButton.onclick = () => dialog.close();
  saveButton.onclick = () => {
    const selected = {};
    for (const field of fields) {
      const family = selectedFamily(field);
      if (field.select.value === 'custom' && !family) {
        field.input.setCustomValidity(text('Enter a valid font family name.', '请输入有效的字体名称。'));
        field.input.reportValidity();
        return;
      }
      selected[field.script] = family;
    }
    dialog.close();
    save(selected);
  };
}
