import { ConfigurationTarget, window, workspace } from 'vscode';
import {
    changeTargetLanguage,
    changeTranslateSource,
    toggleBrowseMode,
    toggleEnableHover,
    toggleMultiLineMerge
} from '../../../src/command/changeTargetLanguage';
import { selectTargetLanguage, selectTranslateSource } from '../../../src/configuration';

// Only the pickers and the provider are replaced. Settings are read and written through the real helper.
jest.mock('../../../src/configuration', () => ({
    ...jest.requireActual('../../../src/configuration'),
    selectTargetLanguage: jest.fn(),
    selectTranslateSource: jest.fn()
}));
jest.mock('../../../src/extension', () => ({ ctx: {}, outputChannel: { appendLine: jest.fn() } }));
jest.mock('../../../src/languageFeature/decoration', () => ({ commentDecorationManager: {} }));
jest.mock('../../../src/translate/manager', () => ({
    translateExtensionProvider: { switchTranslate: async (id: string) => id !== 'Broken' }
}));

const inspect = (key: string) => workspace.getConfiguration('commentTranslate').inspect(key);
const seed = (key: string, value: unknown, target: ConfigurationTarget) =>
    workspace.getConfiguration('commentTranslate').update(key, value, target);

const cases: [string, () => Promise<void>, unknown, unknown][] = [
    ['targetLanguage', changeTargetLanguage, 'en', 'ja'],
    ['source', changeTranslateSource, 'Google', 'Bing'],
    ['multiLineMerge', toggleMultiLineMerge, false, true],
    ['hover.enabled', toggleEnableHover, true, false],
    ['browse.mode', toggleBrowseMode, 'contrast', 'inplace']
];

describe('commands that save a setting', () => {
    beforeEach(async () => {
        (selectTargetLanguage as jest.Mock).mockResolvedValue('ja');
        (selectTranslateSource as jest.Mock).mockResolvedValue('Bing');
        for (const [key] of cases) {
            await seed(key, undefined, ConfigurationTarget.Global);
            await seed(key, undefined, ConfigurationTarget.Workspace);
            await seed(key, undefined, ConfigurationTarget.WorkspaceFolder);
        }
    });

    it.each(cases)('%s is saved to user settings and leaves the workspace alone', async (key, run, before, after) => {
        await seed(key, before, ConfigurationTarget.Global);

        await run();

        expect(inspect(key)?.globalValue).toBe(after);
        expect(inspect(key)?.workspaceValue).toBeUndefined();
        expect(inspect(key)?.workspaceFolderValue).toBeUndefined();
    });

    it.each(cases)('%s still takes effect when the workspace already overrides it', async (key, run, before, after) => {
        await seed(key, before, ConfigurationTarget.Global);
        await seed(key, before, ConfigurationTarget.Workspace);

        await run();

        expect(workspace.getConfiguration('commentTranslate').get(key)).toBe(after);
        expect(inspect(key)?.workspaceValue).toBe(after);
        expect(inspect(key)?.globalValue).toBe(before);
    });

    it('does not save a source that could not be activated', async () => {
        (selectTranslateSource as jest.Mock).mockResolvedValue('Broken');
        const showError = jest.spyOn(window, 'showErrorMessage').mockResolvedValue(undefined);

        await changeTranslateSource();

        expect(showError).toHaveBeenCalledTimes(1);
        expect(inspect('source')?.globalValue).toBeUndefined();
        expect(inspect('source')?.workspaceValue).toBeUndefined();
    });
});
