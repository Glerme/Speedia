import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Roda o inject.ts real contra um DOM mínimo e dispara pointermove/pointerdown
// para checar o bloqueio de pause por hover no feed do Instagram.
const result = await build({ entryPoints: ['src/inject/index.ts'], bundle: true, write: false, format: 'cjs' });
const bundle = result.outputFiles[0].text;

function setup(hostname) {
    let now = 10_000;
    let paused = 0;
    const listeners = {};
    const videos = [];

    class HTMLMediaElementStub {
        constructor() {
            this.dataset = {};
            this.paused = false;
            this.rect = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
        }
        getBoundingClientRect() { return this.rect; }
        pause() { paused++; this.paused = true; }
    }
    class HTMLVideoElementStub extends HTMLMediaElementStub {}

    class XMLHttpRequestStub {
        constructor() {}
        addEventListener() {}
    }
    XMLHttpRequestStub.prototype.open = function () {};

    const context = {
        module: { exports: {} },
        window: {
            location: { hostname },
            addEventListener() {},
            dispatchEvent() {},
        },
        HTMLMediaElement: HTMLMediaElementStub,
        HTMLVideoElement: HTMLVideoElementStub,
        CustomEvent: class {
            constructor(type, init) { this.type = type; this.detail = init?.detail; }
        },
        XMLHttpRequest: XMLHttpRequestStub,
        URL,
        performance: { now: () => now },
        innerWidth: 1000,
        innerHeight: 1000,
        SPEEDIA_EDITION: 'full',
        document: {
            hidden: false,
            addEventListener() {},
            querySelectorAll: (selector) => (selector === 'video' ? videos : []),
        },
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    };
    runInNewContext(bundle, context);

    const fire = (type, init = {}) => {
        for (const fn of listeners[type] || []) fn({ isTrusted: false, ...init });
    };

    return {
        HTMLMediaElement: HTMLMediaElementStub,
        get paused() { return paused; },
        advance(ms) { now += ms; },
        setViewport(width, height) { context.innerWidth = width; context.innerHeight = height; },
        setHidden(hidden) { context.document.hidden = hidden; },
        fire,
        moveMouse(x, y) { fire('pointermove', { pointerType: 'mouse', clientX: x, clientY: y }); },
        video(rect) {
            const el = new HTMLVideoElementStub();
            if (rect) {
                el.rect = { ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top };
            }
            videos.push(el);
            return el;
        },
    };
}

const FULL = { left: 0, top: 0, right: 100, bottom: 100 };

// ------------------------------------------- IG: hover parado sobre o vídeo
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    site.moveMouse(50, 50);
    video.pause();
    assert.equal(site.paused, 0, 'IG com mouse parado sobre o vídeo deve ignorar pause');
    console.log('IG: hover parado sobre o vídeo ignora pause: ok');
}

// ------------------------------------------- IG: input recente permite pausar
{
    const site = setup('instagram.com');
    const video = site.video(FULL);
    site.moveMouse(50, 50);
    site.fire('pointerdown', { isTrusted: true });
    video.pause();
    assert.equal(site.paused, 1, 'pointerdown recente deve permitir a pausa');

    site.advance(400);
    video.pause();
    assert.equal(site.paused, 2, 'click/keydown dentro de 500 ms ainda deve permitir a pausa');

    site.advance(200);
    video.pause();
    assert.equal(site.paused, 2, 'após 500 ms sem input confiável volta a ignorar a pausa');

    site.fire('click', { isTrusted: false });
    site.advance(100);
    video.pause();
    assert.equal(site.paused, 2, 'input não confiável não deve liberar a pausa');
    console.log('IG: input recente (isTrusted) libera a pausa por 500 ms: ok');
}

// ------------------------------------------- IG: wheel recente permite pausar
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    site.moveMouse(50, 50);
    site.fire('wheel', { isTrusted: true });
    video.pause();
    assert.equal(site.paused, 1, 'wheel recente deve liberar a pausa');

    site.advance(600);
    video.pause();
    assert.equal(site.paused, 1, 'após 500 ms sem wheel volta a ignorar a pausa');
    console.log('IG: wheel recente (isTrusted) libera a pausa por 500 ms: ok');
}

// ------------------------------------------- IG: visibilidade do vídeo
{
    const site = setup('www.instagram.com');
    site.setViewport(1000, 100);
    site.moveMouse(50, 10);
    // 59% visível (topo cortado pela viewport) → pausa normal
    const mostlyHidden = site.video({ left: 0, top: -41, right: 100, bottom: 59 });
    mostlyHidden.pause();
    assert.equal(site.paused, 1, 'vídeo com 59% visível deve pausar');
    // 60% exato → ainda ignora
    const halfHidden = site.video({ left: 0, top: -40, right: 100, bottom: 60 });
    halfHidden.pause();
    assert.equal(site.paused, 1, 'vídeo com 60% visível deve ignorar pause');
    console.log('IG: limite de 60% visível: ok');
}

// ------------------------------------------- IG: mouse fora do vídeo
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    video.pause();
    assert.equal(site.paused, 1, 'sem pointermove não há hover');

    site.moveMouse(500, 500);
    video.pause();
    assert.equal(site.paused, 2, 'mouse fora do vídeo deve pausar');
    console.log('IG: mouse fora do vídeo pausa: ok');
}

// ------------------------------------------- IG: mouseout para fora da janela
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    site.moveMouse(50, 50);
    site.fire('mouseout', { relatedTarget: null });
    video.pause();
    assert.equal(site.paused, 1, 'mouseout sem relatedTarget deve zerar a posição do mouse');
    console.log('IG: mouseout para fora da janela zera o hover: ok');
}

// ------------------------------------------- IG: pointermove de toque não conta
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    site.fire('pointermove', { pointerType: 'touch', clientX: 50, clientY: 50 });
    video.pause();
    assert.equal(site.paused, 1, 'pointermove de toque não deve contar como hover de mouse');
    console.log('IG: pointermove de toque não conta como hover: ok');
}

// ------------------------------------------- IG: outro vídeo tocando
{
    const site = setup('www.instagram.com');
    const target = site.video(FULL);
    site.video({ left: 200, top: 200, right: 300, bottom: 300 });
    site.moveMouse(50, 50);
    target.pause();
    assert.equal(site.paused, 1, 'outro <video> tocando deve liberar a pausa');

    const idle = setup('www.instagram.com');
    const target2 = idle.video(FULL);
    idle.video({ left: 200, top: 200, right: 300, bottom: 300 }).pause();
    idle.moveMouse(50, 50);
    target2.pause();
    assert.equal(idle.paused, 1, 'com o outro vídeo pausado o hover volta a bloquear');
    console.log('IG: outro <video> tocando libera a pausa: ok');
}

// ------------------------------------------- IG: aba oculta
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    site.moveMouse(50, 50);
    site.setHidden(true);
    video.pause();
    assert.equal(site.paused, 1, 'document.hidden deve liberar a pausa');
    console.log('IG: document.hidden libera a pausa: ok');
}

// ------------------------------------------- Outros hostnames
{
    const site = setup('notinstagram.com');
    site.moveMouse(50, 50);
    site.video(FULL).pause();
    assert.equal(site.paused, 1, 'hostname com sufixo parecido não deve bloquear a pausa');

    const other = setup('www.example.com');
    other.moveMouse(50, 50);
    other.video(FULL).pause();
    assert.equal(other.paused, 1, 'fora do Instagram a pausa nunca é bloqueada');
    console.log('Outros hostnames pausam normalmente: ok');
}

// ------------------------------------------- Pin do mini player
{
    const site = setup('www.instagram.com');
    const video = site.video(FULL);
    video.dataset.speediaPin = '1';
    site.moveMouse(50, 50);
    video.pause();
    assert.equal(site.paused, 0, 'vídeo com data-speedia-pin=1 continua sem pausar');

    site.fire('keydown', { isTrusted: true });
    video.pause();
    assert.equal(site.paused, 0, 'pin vence mesmo com input recente');
    console.log('IG: data-speedia-pin=1 continua sem pausar: ok');
}

// ------------------------------------------- Áudio não-vídeo no IG
{
    const site = setup('www.instagram.com');
    site.moveMouse(50, 50);
    new site.HTMLMediaElement().pause();
    assert.equal(site.paused, 1, 'o bloqueio por hover vale só para <video>');
    console.log('IG: mídia que não é <video> pausa normalmente: ok');
}

console.log('bloqueio de pause por hover no feed do IG: todos os checks passaram');
