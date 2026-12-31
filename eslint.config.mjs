import js from "@eslint/js";

const names = (...list) => Object.fromEntries(list.map(name => [name, "readonly"]));
const web = names("DOMParser", "TextDecoder", "TextEncoder", "clearTimeout", "console", "setTimeout");
const platform = names("ChromeUtils", "Ci", "Cu", "IOUtils", "PathUtils", "Services", "Zotero");

export default [
	{ ignores: ["build/", "tests/"] },
	js.configs.recommended,
	{
		rules: {
			"no-empty": ["error", { allowEmptyCatch: true }],
			"no-control-regex": "off",
			"no-unused-vars": ["error", { args: "none", caughtErrors: "none", varsIgnorePattern: "^(install|uninstall|startup|shutdown|onMainWindow(Load|Unload))$" }]
		}
	},
	{ files: ["site/*.js"], languageOptions: { globals: names("CSS", "ResizeObserver", "document", "getComputedStyle", "matchMedia", "window") } },
	{ files: ["scripts/*.mjs"], languageOptions: { globals: names("URL") } },
	{
		// The plugin's files share one scope and are loaded in the order that bootstrap.js gives.
		files: ["addon/**/*.js"],
		languageOptions: {
			sourceType: "script",
			globals: {
				...web, ...platform,
				...names("ADDON_INSTALL", "APP_SHUTDOWN", "BACK_TAG", "DAY", "KEY", "MANY", "Problem", "TEST_NAME", "TITLE"),
				KindleBridge: "writable", KindleBridgeMail: "writable"
			}
		},
		rules: { "no-redeclare": "off" }
	},
	{ files: ["addon/bootstrap.js", "addon/content/core.js"], rules: { "no-unused-vars": "off" } },
	{ files: ["addon/prefs.js"], languageOptions: { globals: names("pref") } },
	{ files: ["addon/content/prefs.js"], languageOptions: { globals: names("document", "window") } }
];
