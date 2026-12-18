const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');

function readLanguages() {
  const moduleValue = { exports: {} };
  vm.runInNewContext(ts.transpileModule(
    fs.readFileSync(path.join(root, '../shared/languages.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText, { module: moduleValue, exports: moduleValue.exports, Intl });
  return moduleValue.exports;
}

function nsisText(value) {
  const replacements = { '$': '$$', '"': '$\\"', '\r': '$\\r', '\n': '$\\n', '\t': '$\\t' };
  return value.replace(/[$"\r\n\t]/g, character => replacements[character])
    .replaceAll('{{productName}}', '${PRODUCT_NAME}');
}

function generateInstallerLocales() {
  const { SUPPORTED_LANGUAGES: languages, getLanguageDisplayName } = readLanguages();
  const localeRoot = path.join(root, 'src/renderer/i18n/locales');
  const english = JSON.parse(fs.readFileSync(path.join(localeRoot, 'en/translation.json'), 'utf8')).installer;
  if (!english || typeof english !== 'object') throw new Error('Missing installer English translations');
  const entries = Object.entries(english);
  for (const [key, value] of entries) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key) || typeof value !== 'string' || !value.trim()) {
      throw new Error('Invalid installer translation: ' + key);
    }
  }
  const variable = key => '$Chatter' + key[0].toUpperCase() + key.slice(1);
  const lines = [
    '; Generated from shared/languages.ts and i18n/locales/*/translation.json.',
    ...entries.map(([key]) => 'Var ' + variable(key).slice(1)), '',
    'Function ChatterLoadTranslations', '  ${Switch} $ChatterLanguageCode',
  ];
  for (const code of languages.filter(code => code !== 'en').concat('en')) {
    if (!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(code)) throw new Error('Invalid installer language: ' + code);
    let translated = {};
    try {
      translated = JSON.parse(fs.readFileSync(path.join(localeRoot, code, 'translation.json'), 'utf8')).installer ?? {};
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    lines.push(code === 'en' ? '    ${Default}' : '    ${Case} "' + code + '"');
    for (const [key, fallback] of entries) {
      const value = typeof translated[key] === 'string' && translated[key].trim() ? translated[key] : fallback;
      lines.push('      StrCpy ' + variable(key) + ' "' + nsisText(value) + '"');
    }
    lines.push('      ${Break}');
  }
  lines.push('  ${EndSwitch}', 'FunctionEnd', '', 'Function ChatterDetectLanguage',
    '  StrCpy $ChatterLanguageCode "en"',
    "  System::Call 'kernel32::GetUserDefaultLocaleName(w .r0, i 85)'");
  for (const code of languages) {
    lines.push('  ${If} $0 == "' + code + '"',
      '    StrCpy $ChatterLanguageCode "' + code + '"', '    Return', '  ${EndIf}');
  }
  const bases = new Set();
  for (const code of languages) {
    const base = code.split('-')[0];
    if (bases.has(base)) continue;
    bases.add(base);
    lines.push('  StrCpy $1 $0 ' + base.length, '  ${If} $1 == "' + base + '"',
      '    StrCpy $ChatterLanguageCode "' + code + '"', '    Return', '  ${EndIf}');
  }
  lines.push('FunctionEnd', '', 'Function ChatterAddLanguages');
  languages.forEach((code, index) => {
    lines.push('  ${NSD_CB_AddString} $ChatterLanguageSelect "' + nsisText(getLanguageDisplayName(code)) + '"',
      '  ${If} $ChatterLanguageCode == "' + code + '"',
      '    SendMessage $ChatterLanguageSelect ${CB_SETCURSEL} ' + index + ' 0', '  ${EndIf}');
  });
  lines.push('FunctionEnd', '', 'Function ChatterLanguageSelected', '  Pop $0',
    '  SendMessage $ChatterLanguageSelect ${CB_GETCURSEL} 0 0 $0', '  ${Switch} $0');
  languages.forEach((code, index) => {
    lines.push('    ${Case} ' + index, '      StrCpy $ChatterLanguageCode "' + code + '"', '      ${Break}');
  });
  lines.push('  ${EndSwitch}', '  Call ChatterLoadTranslations',
    '  Call ChatterRefreshLanguage', 'FunctionEnd', '');
  const output = lines.join('\n');
  const target = path.join(root, 'build/installer-locales.nsh');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== output) fs.writeFileSync(target, output);
}

if (require.main === module) generateInstallerLocales();
module.exports = { generateInstallerLocales, nsisText };
