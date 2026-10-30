import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Roda o registro de eventos real com UI/estado/mídia falsos, para checar o Esc que fecha o PiP.
const result = await build({
    stdin: {
        contents: "export * from './src/content/events';\nexport * from './src/shared/shortcuts';",
        resolveDir: process.cwd(), loader: 'ts',
    },
    bundle: true, write: false, format: 'cjs',
    plugins: [{ name: 'stubs', setup(build) {
        build.onResolve({ filter: /^\.\/(state|ui|speed|pip|loop)$/ }, ({ path }) => ({ path, namespace: 'stub' }));
        build.onResolve({ filter: /^\.\/i18n$/ }, () => ({ path: 'i18n', namespace: 'stub' }));
        build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: path === './state'
            ? 'export const state = globalThis.state, settings = globalThis.settings, armed = new Set(), autoPaused = new WeakMap(), suppressed = new WeakSet(), t = x => x; export const allVideos = () => []; export const refreshPlayerRoots = () => {};'
            : path === './ui' ? 'export const ui = globalThis.ui; export function toast() {} export function renderSettings() {} export function syncHost() {}'
                : path === './speed' ? 'export function applySpeed() {} export function setSpeed() {} export function stepSpeed() {}'
                    : path === './pip' ? 'export function dismiss() { globalThis.dismissCalls++; } export function registerTabPip() {} export function audible() { return true; } export function recentInput() { return false; } export function muteOther() {} export function sizeMini() {} export function unpin() {} export function pin() {} export function vis() { return { r: {}, area: 0, ratio: 0 }; } export function covered() { return false; } export function toggleMute() {}'
                        : path === './loop' ? 'export function schedule() {}'
                            : 'export const speediaMsg = (k) => k;' }));
    } }],
});

class Element {}
class HTMLElement extends Element {
    constructor(tagName = 'DIV') { super(); this.tagName = tagName; this.isContentEditable = false; }
}
class HTMLVideoElement extends HTMLElement {}
class ShadowRoot {}

const state = { pinned: null, active: null, lastInput: 0, mx: 0, my: 0, mode: 'mini' };
const settings = { shortcuts: {}, autoPip: true, tabPip: false };
const ui = { host: { style: { setProperty() {} }, dataset: {} } };
const listeners = {};
const context = {
    module: { exports: {} }, state, settings, ui, dismissCalls: 0,
    Element, HTMLElement, HTMLVideoElement, ShadowRoot,
    window: { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); } },
    document: {
        addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
        documentElement: {}, fullscreenElement: null, pictureInPictureElement: null,
        exitPictureInPicture: async () => { context.exitCalls++; },
        exitFullscreen: async () => {},
    },
    exitCalls: 0,
    performance: { now: () => 0 },
    MutationObserver: class { observe() {} },
    setInterval: () => 0,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    chrome: {
        storage: {
            sync: { get: async () => ({}) },
            onChanged: { addListener() {} },
        },
    },
};
runInNewContext(result.outputFiles[0].text, context);
const { registerEvents, SPEEDIA_ACTIONS, speediaDefaultShortcuts } = context.module.exports;
registerEvents();
await new Promise((r) => setTimeout(r, 0)); // deixa o chrome.storage.sync.get aplicar os padrões

// closePip existe nos padrões com Escape.
assert.equal(SPEEDIA_ACTIONS.find((a) => a.id === 'closePip').def, 'Escape');
assert.equal(speediaDefaultShortcuts().closePip, 'Escape');
assert.equal(settings.shortcuts.closePip, 'Escape');

const keydown = listeners.keydown[0];
const esc = (target = new Element()) => {
    const e = {
        isTrusted: true, repeat: false, code: 'Escape', key: 'Escape',
        ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
        composedPath: () => [target], prevented: 0, stopped: 0,
        preventDefault() { this.prevented++; }, stopImmediatePropagation() { this.stopped++; },
    };
    keydown(e);
    return e;
};

// Mini player aberto: Esc fecha e não deixa o site ver a tecla.
state.pinned = new HTMLVideoElement();
let e = esc();
assert.equal(context.dismissCalls, 1);
assert.equal(e.prevented, 1);
assert.equal(e.stopped, 1);

// Só PiP nativo: sai da janela nativa, também com preventDefault.
state.pinned = null;
context.document.pictureInPictureElement = new HTMLVideoElement();
e = esc();
assert.equal(context.exitCalls, 1);
assert.equal(e.prevented, 1);
assert.equal(e.stopped, 1);

// Sem PiP: o site recebe o Esc intacto.
context.document.pictureInPictureElement = null;
e = esc();
assert.equal(e.prevented, 0);
assert.equal(e.stopped, 0);
assert.equal(context.dismissCalls, 1);
assert.equal(context.exitCalls, 1);

// Digitando em input/textarea/contentEditable: Esc não é interceptado.
state.pinned = new HTMLVideoElement();
for (const target of [new HTMLElement('INPUT'), new HTMLElement('TEXTAREA')]) {
    e = esc(target);
    assert.equal(e.prevented, 0);
    assert.equal(e.stopped, 0);
}
const editable = new HTMLElement('DIV');
editable.isContentEditable = true;
e = esc(editable);
assert.equal(e.prevented, 0);
assert.equal(e.stopped, 0);
assert.equal(context.dismissCalls, 1);

console.log('Esc fecha mini player/PiP nativo com preventDefault e é ignorado sem PiP ou em campos de texto');
