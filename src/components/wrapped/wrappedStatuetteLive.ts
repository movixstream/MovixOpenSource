/**
 * La statuette de la page « Ton profil » en vraie 3D, dessinée par le
 * navigateur (three.js). La planche de vues rendues d'avance reste pour les
 * appareils sans WebGL 2 ou à petite mémoire, et si le modèle ne vient pas.
 *
 * Le modèle vient de Blender (`brand/wrapped-statuette/live.py`) : le socle
 * (`Base`) et la figure qui tourne (`Turn`). Pour que l'or brille comme dans
 * les rendus, ses reflets viennent des mêmes panneaux de studio, aux mêmes
 * places et à la même force, assemblés en carte de reflets. La caméra est
 * celle des rendus : au repos, la statuette tombe exactement là où tombaient
 * les images, et la gravure du site reste sur la plaque.
 *
 * Ce module n'est chargé qu'une page avant celle du profil, et seulement si la
 * statuette y sera en 3D : three.js ne pèse rien sur le reste du site.
 */
import {
    AgXToneMapping, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
    PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, SRGBColorSpace, Vector3, WebGLRenderer, type Material, type Object3D, type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { wrappedLeanScreen } from '@/utils/wrappedMotion';

/** `<trophée>.json`, écrit par `live.py`. Repère glTF : Y en haut, la caméra regarde vers −Z. */
export interface WrappedStatuetteLiveInfo {
    trophy: string;
    camera: { width: number; height: number; scale: number; distance: number; eye: number; middle: number };
    /** Coin haut gauche de la plaque dans l'image rendue (px). */
    plaquePx: [number, number];
    plaque: { center: [number, number, number]; width: number; height: number };
    panels: { name: string; corners: number[][]; strength: number; color: number[]; fade?: [number, number, number] }[];
    exposure: number;
}

/**
 * La gravure de la plaque, telle que la page la mesure (`.wrapped-statuette-plaque`) : les lettres
 * gardées (ellipse comprise), la ligne du dessous, la part de taille qui fait tenir le pseudo, les
 * polices et la couleur calculées. Les lettres apparaissent une à une à partir de `at` (horloge
 * `performance.now()`, en ms), tous les `step` ms ; puis la ligne du dessous.
 */
export interface WrappedStatuetteEngraving {
    letters: string[];
    sub: string;
    fit: number;
    color: string;
    main: { family: string; weight: string };
    second: { family: string; weight: string };
    at: number;
    step: number;
}

export interface WrappedStatuetteLive {
    /** Peint la statuette, sa figure tournée de `angle` degrés. */
    draw: (angle: number) => void;
    /** Grave (ou regrave) la plaque. */
    engrave: (engraving: WrappedStatuetteEngraving) => void;
    /** La main qui passe au-dessus (−1 à 1 de gauche à droite, de haut en bas) : la statuette se penche un peu vers elle. */
    lean: (x: number, y: number) => void;
    resize: () => void;
    dispose: () => void;
}

/** Penchée au plus de tant de degrés : assez pour voir le relief, pas assez pour perdre la plaque. */
const LEAN_YAW = 22;
const LEAN_PITCH = 9;
/** Hauteur (glTF) autour de laquelle elle se penche : le haut du socle. */
const LEAN_PIVOT = 0.3;
/** Le point d'où la carte de reflets est prise : le buste de la figure. */
const ENV_AT = new Vector3(0, 0.85, 0);
const FADE_STEPS = 24;
/** Finesse de la gravure : pixels de sa toile pour la hauteur de la plaque. */
const PLATE_PX = 420;

/** Les panneaux du studio, chacun une face qui émet sa force (un dégradé vertical pour ceux qui en ont un). */
function studio(info: WrappedStatuetteLiveInfo): Scene {
    const scene = new Scene();
    scene.background = new Color(0, 0, 0);
    const material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false });
    for (const panel of info.panels) {
        const [tl, tr, br, bl] = panel.corners.map(corner => new Vector3(corner[0], corner[1], corner[2]));
        const rows = panel.fade ? FADE_STEPS : 1;
        const positions: number[] = [], colors: number[] = [], index: number[] = [];
        for (let row = 0; row <= rows; row += 1) {
            const v = row / rows;                       // 0 en bas, 1 en haut
            const left = bl.clone().lerp(tl, v), right = br.clone().lerp(tr, v);
            let power = panel.strength;
            if (panel.fade) {
                const [rest, from, to] = panel.fade;
                power *= rest + (1 - rest) * Math.min(1, Math.max(0, (v - from) / (to - from)));
            }
            positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
            for (let side = 0; side < 2; side += 1) colors.push(panel.color[0] * power, panel.color[1] * power, panel.color[2] * power);
            if (row > 0) {
                const a = (row - 1) * 2;
                index.push(a, a + 1, a + 3, a, a + 3, a + 2);
            }
        }
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
        geometry.setIndex(index);
        scene.add(new Mesh(geometry, material));
    }
    return scene;
}

/** Le mélange de la teinte CSS des images (58 % de la couleur de l'ambiance, 42 % de sa lumière, à 92 %), en sRGB. */
function lacquerTint(primary: string, light: string): Color | null {
    try {
        const a = new Color().setStyle(primary).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
        const b = new Color().setStyle(light).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace);
        const mix = (x: number, y: number) => 1 - 0.92 * (1 - (0.58 * x + 0.42 * y));
        return new Color().setRGB(mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b), SRGBColorSpace);
    } catch {
        return null;
    }
}

function disposeTree(root: Object3D) {
    root.traverse(node => {
        const mesh = node as Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        for (const material of ([] as Material[]).concat(mesh.material)) material.dispose();
    });
}

/**
 * Charge le modèle et prépare la toile. `comp` : la composition de la page (sa
 * taille et sa plaque, en px du rendu recadré) ; la toile la couvre exactement.
 * `tint` : la couleur de l'ambiance que prend la laque du socle (comme la
 * teinte CSS des images).
 */
export async function createWrappedStatuetteLive({ canvas, model: file, info, comp, tint, signal }: {
    canvas: HTMLCanvasElement;
    /** Le fichier GLB, déjà téléchargé. */
    model: ArrayBuffer;
    info: WrappedStatuetteLiveInfo;
    comp: { size: readonly [number, number]; plaque: readonly number[] };
    /** Couleurs CSS de l'ambiance ; la laque prend leur mélange, comme la teinte des images. */
    tint: { primary: string; light: string } | null;
    signal?: AbortSignal;
}): Promise<WrappedStatuetteLive> {
    const leanScreen = typeof window !== 'undefined' && wrappedLeanScreen({ coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, width: window.innerWidth, height: window.innerHeight });
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: leanScreen ? 'default' : 'high-performance' });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = SRGBColorSpace;
    // Les rendus de Blender passent par AgX : la même courbe garde l'or et ses blancs.
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = 2 ** info.exposure;

    const scene = new Scene();
    const pmrem = new PMREMGenerator(renderer);
    const lights = studio(info);
    // Sur téléphone, une carte d'environnement 256×256 divise par 4 la VRAM PMREM sans perte visible sur petit écran.
    const environment: Texture = pmrem.fromScene(lights, 0, 0.05, 50, { size: leanScreen ? 256 : 512, position: ENV_AT }).texture;
    disposeTree(lights);
    pmrem.dispose();
    scene.environment = environment;

    let gltf;
    try {
        const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
        gltf = await loader.parseAsync(file, '');
    } catch (error) {
        environment.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        canvas.width = 0;
        canvas.height = 0;
        throw error;
    }
    const model = gltf.scene;
    if (signal?.aborted) {
        disposeTree(model);
        environment.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        canvas.width = 0;
        canvas.height = 0;
        throw new DOMException('Aborted', 'AbortError');
    }

    // La figure tourne autour de l'axe vertical : un pivot à l'origine porte son nœud (qui garde sa
    // propre transformation, celle de la quantification des sommets).
    const turn = model.getObjectByName('Turn');
    const spin = new Group();
    if (turn) {
        turn.parent?.add(spin);
        spin.add(turn);
    }
    // Toute la statuette se penche autour du haut du socle.
    const lean = new Group();
    lean.position.set(0, LEAN_PIVOT, 0);
    model.position.set(0, -LEAN_PIVOT, 0);
    lean.add(model);
    scene.add(lean);

    const tone = tint ? lacquerTint(tint.primary, tint.light) : null;
    model.traverse(node => {
        const mesh = node as Mesh;
        if (!mesh.isMesh) return;
        const material = mesh.material as MeshPhysicalMaterial;
        material.envMapIntensity = 1;
        // La laque noire du socle : ses reflets prennent la couleur de l'ambiance (les images la multiplient par elle).
        if (material.name === 'base' && tone) {
            const lacquer = new MeshPhysicalMaterial({
                name: 'base', color: material.color.clone().multiply(tone), roughness: 0.22, metalness: 0,
                specularColor: tone, specularIntensity: 1, ior: 1.6,
            });
            material.dispose();
            mesh.material = lacquer;
        }
    });

    // La caméra des rendus, décentrée vers le bas (shift) : en three.js, un cadre plus grand centré sur
    // l'axe optique, dont on ne montre que la composition de la page.
    const { width: W, height: H, scale, distance, eye, middle } = info.camera;
    const camera = new PerspectiveCamera(2 * Math.atan(H / (2 * scale * distance)) * 180 / Math.PI, W / H, 0.05, 50);
    camera.position.set(0, eye, distance);
    const offsetX = info.plaquePx[0] - comp.plaque[0], offsetY = info.plaquePx[1] - comp.plaque[1] + (eye - middle) * scale;
    camera.setViewOffset(W, H, offsetX, offsetY, comp.size[0], comp.size[1]);
    camera.updateProjectionMatrix();

    // La gravure : une toile posée sur la face de la plaque, un souffle devant elle. Elle penche avec le socle.
    const { center, width: plateW, height: plateH } = info.plaque;
    const plate = document.createElement('canvas');
    const platePx = leanScreen ? 256 : PLATE_PX;
    plate.height = platePx;
    plate.width = Math.round(platePx * plateW / plateH);
    const pen = plate.getContext('2d');
    const engraved = new CanvasTexture(plate);
    engraved.colorSpace = SRGBColorSpace;
    engraved.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const letterMaterial = new MeshBasicMaterial({ map: engraved, transparent: true, toneMapped: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const letterPlane = new Mesh(new PlaneGeometry(plateW, plateH), letterMaterial);
    letterPlane.position.set(center[0], center[1], center[2] + 0.0004);
    letterPlane.renderOrder = 1;
    model.add(letterPlane);
    let engraving: WrappedStatuetteEngraving | null = null;
    let engraveFrame = 0;

    let angle = 0, size = { width: 0, height: 0 };
    const leanNow = { x: 0, y: 0 }, leanTo = { x: 0, y: 0 };
    let frame = 0, last = 0, disposed = false;

    const render = () => {
        if (disposed || !size.width || document.hidden) return;
        spin.rotation.y = angle * Math.PI / 180;
        lean.rotation.set(leanNow.y * LEAN_PITCH * Math.PI / 180, leanNow.x * LEAN_YAW * Math.PI / 180, 0);
        lean.updateMatrixWorld(true);
        renderer.render(scene, camera);
    };

    /**
     * Peint la gravure comme la feuille de style de la page : marges de 4,6 %, le pseudo à 40 % de la
     * hauteur (× `fit`), la ligne du dessous à 17 %, en capitales espacées, un écart de 7 % entre les
     * deux ; une arête claire sous chaque lettre et une ombre au-dessus. Rend vrai tant qu'une lettre
     * reste à venir.
     */
    const paintPlate = (now: number): boolean => {
        if (!pen || !engraving) return false;
        const { letters, sub, fit, color, main, second, at, step } = engraving;
        const W2 = plate.width, H2 = plate.height, room = W2 * (1 - 2 * 0.046), edge = Math.max(1, H2 / 110);
        pen.clearRect(0, 0, W2, H2);
        const mainSize = H2 * 0.4 * fit, subSize = H2 * 0.17;
        const mainLine = mainSize * 1.08, subLine = subSize * 1.1, gap = H2 * 0.07;
        const top = (H2 - (mainLine + gap + subLine)) / 2;
        pen.textBaseline = 'middle';
        const withSpacing = (spacing: number) => { (pen as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${spacing}px`; };
        const shadowed = (text: string, x: number, y: number) => {
            pen.fillStyle = 'rgba(255,255,255,0.34)';
            pen.fillText(text, x, y + edge);
            pen.fillStyle = 'rgba(0,0,0,0.3)';
            pen.fillText(text, x, y - edge);
            pen.fillStyle = color;
            pen.fillText(text, x, y);
        };
        // Le pseudo : lettre par lettre, chacune à sa place dans la ligne entière.
        pen.font = `${main.weight} ${mainSize}px ${main.family}`;
        withSpacing(mainSize * 0.005);
        pen.textAlign = 'left';
        const whole = letters.join('');
        let x = (W2 - Math.min(room, pen.measureText(whole).width)) / 2;
        const y = top + mainLine / 2;
        let pending = false;
        letters.forEach((letter, index) => {
            const shown = Math.min(1, Math.max(0, (now - (at + index * step)) / 280));
            if (shown < 1) pending = true;
            const advance = pen.measureText(letters.slice(0, index + 1).join('')).width - pen.measureText(letters.slice(0, index).join('')).width;
            if (shown > 0) {
                pen.globalAlpha = shown;
                shadowed(letter, x, y);
            }
            x += advance;
        });
        // La ligne du dessous, après la dernière lettre ; coupée d'une ellipse si elle déborde.
        const subShown = Math.min(1, Math.max(0, (now - (at + 100 + letters.length * step)) / 500));
        if (subShown < 1) pending = true;
        if (subShown > 0 && sub) {
            pen.font = `${second.weight} ${subSize}px ${second.family}`;
            withSpacing(subSize * 0.16);
            let text = sub.toLocaleUpperCase();
            while (text.length > 1 && pen.measureText(text).width > room) text = `${text.slice(0, -2)}…`;
            pen.textAlign = 'center';
            pen.globalAlpha = 0.86 * subShown;
            // L'espacement s'ajoute aussi après la dernière lettre : le texte se recentre d'autant (comme `text-indent`).
            shadowed(text, W2 / 2 + subSize * 0.08, top + mainLine + gap + subLine / 2);
        }
        pen.globalAlpha = 1;
        withSpacing(0);
        engraved.needsUpdate = true;
        return pending;
    };
    const engraveLoop = (now: number) => {
        engraveFrame = 0;
        const pending = paintPlate(now);
        render();
        if (pending && !disposed) engraveFrame = requestAnimationFrame(engraveLoop);
    };

    // Le penché suit la main d'un mouvement amorti, puis s'arrête de peindre.
    const settle = (now: number) => {
        frame = 0;
        const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
        last = now;
        const k = 1 - Math.exp(-dt * 7);
        leanNow.x += (leanTo.x - leanNow.x) * k;
        leanNow.y += (leanTo.y - leanNow.y) * k;
        render();
        if (Math.abs(leanTo.x - leanNow.x) + Math.abs(leanTo.y - leanNow.y) > 0.001) frame = requestAnimationFrame(settle);
    };

    const live: WrappedStatuetteLive = {
        draw(next) {
            angle = next;
            render();
        },
        engrave(next) {
            engraving = next;
            if (!engraveFrame && !disposed) engraveFrame = requestAnimationFrame(engraveLoop);
        },
        lean(x, y) {
            leanTo.x = Math.max(-1, Math.min(1, x));
            leanTo.y = Math.max(-1, Math.min(1, y));
            if (!frame && !disposed) {
                last = performance.now();
                frame = requestAnimationFrame(settle);
            }
        },
        resize() {
            const width = canvas.clientWidth, height = canvas.clientHeight;
            if (!width || !height) return;
            size = { width, height };
            renderer.setPixelRatio(Math.min(leanScreen ? 1.5 : 2, window.devicePixelRatio || 1));
            renderer.setSize(width, height, false);
            render();
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            cancelAnimationFrame(frame);
            cancelAnimationFrame(engraveFrame);
            disposeTree(model);
            engraved.dispose();
            environment.dispose();
            plate.width = 0;
            plate.height = 0;
            renderer.dispose();
            renderer.forceContextLoss();
            canvas.width = 0;
            canvas.height = 0;
        },
    };
    live.resize();
    return live;
}
