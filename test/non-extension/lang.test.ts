import { loadModule } from 'cld3-asm';
import { detectLanguage, disposeIdentifier } from '../../src/lang';

jest.mock('cld3-asm', () => ({
    loadModule: jest.fn(jest.requireActual('cld3-asm').loadModule),
}));

afterEach(async () => {
    await disposeIdentifier();
    jest.clearAllMocks();
});

test('concurrent detections share one module and identify each text independently', async () => {
    const texts = [
        'The library identifies the language of each sentence independently.',
        '这是一段用于测试语言识别功能的中文说明。',
        'Cette bibliothèque reconnaît la langue de chaque phrase.',
        'この文章は言語を識別する機能をテストするために書かれました。',
    ];

    await expect(Promise.all(texts.map(detectLanguage))).resolves.toEqual(['en', 'zh', 'fr', 'ja']);
    await expect(detectLanguage(texts[0])).resolves.toBe('en');
    expect(loadModule).toHaveBeenCalledTimes(1);
});

test('a failed initialization allows the next detection to load the module', async () => {
    const error = new Error('module initialization failed');
    jest.mocked(loadModule).mockRejectedValueOnce(error);

    const text = 'The library identifies the language of this sentence.';
    await expect(detectLanguage(text)).rejects.toBe(error);
    await expect(detectLanguage(text)).resolves.toBe('en');
    expect(loadModule).toHaveBeenCalledTimes(2);
});
