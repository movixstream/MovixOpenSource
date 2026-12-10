/**
 * Une salle du Wrapped en vraie 3D, pour le mode « salle 3D » du lecteur.
 *
 * Le modèle et ses textures viennent de Blender (`brand/wrapped-rooms/live.py`).
 * La lumière du rendu y est cuite en deux couches : celle de la salle (lampes,
 * néons, appliques) et celle de l'écran seul. Ici on les mélange en direct,
 * comme dans un vrai cinéma : la salle s'éteint quand le film démarre, se
 * rallume à la pause, et l'écran éclaire les rangs de la couleur de l'image.
 *
 * La vidéo n'est pas une texture : elle reste dans le DOM, sous cette toile,
 * posée sur l'écran par une transformation CSS (`onScreen`). L'écran de la
 * salle est un trou transparent dans la toile ; ce qui passe devant le cache
 * quand même, puisque la toile est au-dessus de la vidéo. Les vidéos protégées
 * ou venues d'un autre domaine marchent ainsi comme les autres.
 *
 * Ce module n'est chargé que quand le mode est allumé : three.js ne pèse rien
 * sur le reste du lecteur.
 *
 * Chaque salle a sa propre toile, créée ici et retirée à la fin : une toile
 * dont le contexte WebGL a été coupé (`forceContextLoss`) ne peut plus en
 * redonner un vivant.
 */
import {
    AgXToneMapping, BackSide, BufferGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, Material, Mesh, MeshBasicMaterial, NoBlending,
    NoColorSpace, PerspectiveCamera, RingGeometry, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, Texture, TextureLoader, Vector3, WebGLRenderer,
    type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { buildCinemaRayBvh, type CinemaRayBvh, type CinemaRayHit } from '@/utils/cinemaRayBvh';
import {
    CINEMA_ROOM_DIM, cinemaCenter, cinemaLookAngles, cinemaLookView, cinemaNormal, cinemaSpotEye, cinemaVideoTransform, cinemaWatchView,
    mixCinemaView, type CinemaCorners, type CinemaRoomMeta, type CinemaVec3, type CinemaView,
} from '@/utils/playerCinemaRoom';

/** Lumières de la salle : film en cours, pause, salle allumée (on regarde autour de soi). */
export type CinemaRoomLights = 'film' | 'pause' | 'house';

export interface CinemaRoom3d {
    resize: (width: number, height: number) => void;
    /** Se mettre à cet endroit et regarder le film. */
    watch: (eye: CinemaVec3, instant?: boolean) => void;
    /** Lever les yeux de l'écran pour regarder autour de soi. */
    explore: () => void;
    /** Tourner la tête de tant de pixels de glissement. */
    look: (dx: number, dy: number) => void;
    lights: (level: CinemaRoomLights) => void;
    /**
     * L'endroit visé sous ce point de la toile (px depuis son coin haut gauche) : pose le repère
     * et renvoie l'œil de qui s'y mettrait, ou `null` si l'on ne peut pas s'y mettre.
     */
    aim: (x: number, y: number) => CinemaVec3 | null;
    /** Retire le repère. */
    clearAim: () => void;
    dispose: () => void;
}

export interface CinemaRoom3dOptions {
    /** L'élément où poser la toile de la salle ; elle en prend toute la place. */
    host: HTMLElement;
    /** La vidéo du lecteur : on y lit la couleur moyenne de l'image, pour la lumière de l'écran. */
    video: HTMLVideoElement | null;
    meta: CinemaRoomMeta;
    /** Le modèle (.glb compressé meshopt) : objets `room…` et, parfois, `far…` (décor lointain). */
    model: string;
    /** Adresse d'une texture de lumière ; `small` vaut pour les petites mémoires. */
    atlas: (layer: 'house' | 'screen' | 'far', small: boolean) => string;
    eye: CinemaVec3;
    /** Transformation CSS qui pose la vidéo sur l'écran ; rappelée à chaque mouvement de caméra. */
    onScreen: (transform: string) => void;
    /**
     * Le contexte WebGL est perdu pendant la séance (pilote relancé, trop de toiles WebGL dans
     * l'onglet) : la salle ne se dessinera plus, il faut la recréer.
     */
    onLost?: () => void;
}

const FLIGHT_MS = 1400;
/** Les cadres passent ce peu devant leur mur, pour ne pas se battre avec lui. */
const FRAME_LIFT = 0.006;
const FRAME_DARK = new Color('#0d0b10');
const AIM_OK = new Color('#ffffff');
const AIM_NO = new Color('#ff5a5a');
/** Radians de regard par pixel de glissement. */
const LOOK_SPEED = 0.0042;
/**
 * La lumière de l'écran a été cuite pour un écran tout blanc. Une image de film est bien plus
 * sombre en moyenne : on la remonte un peu pour que la salle vive avec elle.
 */
const SCREEN_GAIN = 2.4;
/** Lumière de l'écran quand on ne peut pas lire l'image (vidéo protégée) ou qu'elle est à l'arrêt. */
const SCREEN_NEUTRAL = new Color(0.2, 0.21, 0.24);
/** Vitesse des lumières (par seconde) : la salle s'éteint lentement, se rallume plus vite. */
const DIM_SPEED = 0.55;
const RAISE_SPEED = 1.6;
const COLOR_SPEED = 5;
/** Sans mouvement de caméra, seules les lumières changent : inutile de peindre plus souvent. */
const IDLE_FRAME_MS = 40;

const VERTEX = /* glsl */`
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Lumière de chaque couche lue dans sa texture, puis la courbe de rendu (AgX, comme dans Blender).
// Échelle logarithmique : plage × (2^(stops × (pixel − 1)) − 2^−stops) ; sans stops (anciens fichiers), (pixel)³ × plage.
const FRAGMENT = /* glsl */`
uniform sampler2D houseMap;
uniform sampler2D screenMap;
uniform float houseSpan;
uniform float screenSpan;
uniform float stops;
uniform float house;
uniform vec3 screenColor;
varying vec2 vUv;
vec3 decode(vec3 value, float span) {
    return stops > 0.0 ? span * (exp2(stops * (value - 1.0)) - exp2(-stops)) : value * value * value * span;
}
void main() {
    vec3 light = decode(texture2D(houseMap, vUv).rgb, houseSpan) * house
        + decode(texture2D(screenMap, vUv).rgb, screenSpan) * screenColor;
    gl_FragColor = vec4(light, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Un grain très fin casse les marches dans les dégradés sombres.
    float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor.rgb += grain / 255.0;
}`;

const SKY_FRAGMENT = /* glsl */`
uniform vec3 sky;
void main() {
    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

function frameGeometry(corners: CinemaCorners): BufferGeometry {
    const normal = cinemaNormal(corners);
    const lifted = corners.map(corner => corner.map((value, axis) => value + normal[axis] * FRAME_LIFT));
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(lifted.flat(), 3));
    geometry.setIndex([0, 3, 2, 0, 2, 1]);
    return geometry;
}

function loadLight(url: string): Promise<Texture> {
    return new TextureLoader().loadAsync(url).then(texture => {
        // Convention glTF : l'image n'est pas retournée. Ce sont des mesures de lumière, pas des couleurs d'écran.
        texture.flipY = false;
        texture.colorSpace = NoColorSpace;
        return texture;
    });
}

function blackTexture(): DataTexture {
    const texture = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    texture.needsUpdate = true;
    return texture;
}

/** Le rapport largeur / hauteur de l'image de la vidéo, ou `null` tant qu'on ne le connaît pas. */
function videoAspect(video: HTMLVideoElement | null): number | null {
    return video && video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : null;
}

export async function createCinemaRoom({ host, video, meta, model, atlas, eye: firstEye, onScreen, onLost }: CinemaRoom3dOptions): Promise<CinemaRoom3d> {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    // On demande le contexte nous-mêmes : sans WebGL 2, ou avec un contexte déjà perdu (carte graphique
    // occupée, trop de toiles), three.js planterait en lisant ses réglages.
    const context = canvas.getContext('webgl2', {
        alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance', depth: true, stencil: false,
    });
    if (!context || context.isContextLost()) throw new Error('WebGL 2 indisponible');
    const renderer = new WebGLRenderer({ canvas, context });
    renderer.setClearColor(0x000000, 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = Math.pow(2, meta.exposure);
    renderer.outputColorSpace = SRGBColorSpace;

    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const small = renderer.capabilities.maxTextureSize < meta.atlas.house || (memory !== undefined && memory <= 4)
        || Math.min(window.screen.width, window.screen.height) < 600;

    const disposables: (BufferGeometry | Material | Texture)[] = [];
    const keep = <T extends BufferGeometry | Material | Texture>(item: T): T => { disposables.push(item); return item; };
    let disposed = false;
    const lost = () => { if (!disposed) onLost?.(); };
    canvas.addEventListener('webglcontextlost', lost);
    host.appendChild(canvas);
    const release = () => {
        disposed = true;
        canvas.removeEventListener('webglcontextlost', lost);
        for (const item of disposables) item.dispose();
        renderer.dispose();
        // Rend la mémoire de la carte graphique tout de suite ; la toile ne resservira plus.
        renderer.forceContextLoss();
        canvas.remove();
    };

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const [gltf, houseMap, screenMap, farMap] = await Promise.all([
        loader.loadAsync(model),
        loadLight(atlas('house', small)),
        loadLight(atlas('screen', small)),
        meta.atlas.far ? loadLight(atlas('far', small)) : Promise.resolve(null),
    ]).catch((error: unknown) => { release(); throw error; });
    keep(houseMap).anisotropy = renderer.capabilities.getMaxAnisotropy();
    keep(screenMap);
    if (farMap) keep(farMap);
    const black = keep(blackTexture());

    const scene = new Scene();
    const screenColor = new Color().copy(SCREEN_NEUTRAL);
    const houseLevel = { value: 1 };
    const lit = (house: Texture, houseSpan: number, screen: Texture, screenSpan: number, level: { value: number }) => keep(new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        // Vue des deux côtés : rideaux et cadres n'ont qu'une face.
        side: DoubleSide,
        uniforms: {
            houseMap: { value: house }, screenMap: { value: screen }, houseSpan: { value: houseSpan }, screenSpan: { value: screenSpan },
            stops: { value: meta.stops ?? 0 }, house: level, screenColor: { value: screenColor },
        },
    }));
    const roomMaterial = lit(houseMap, meta.span.house, screenMap, meta.span.screen, houseLevel);
    // Le décor lointain (ville, ciel) ne s'éteint pas avec la salle et l'écran ne l'éclaire pas.
    const farMaterial = farMap ? lit(farMap, meta.span.far ?? 1, black, 0, { value: 1 }) : roomMaterial;

    const isFar = (object: Object3D): boolean => {
        for (let node: Object3D | null = object; node; node = node.parent) if (node.name.startsWith('far')) return true;
        return false;
    };
    scene.add(gltf.scene);
    scene.updateMatrixWorld(true);
    /** Ce sur quoi l'on peut viser : la salle, pas le décor lointain. Sommets recopiés dans le repère de la salle. */
    const solid: number[] = [];
    const corner = new Vector3();
    gltf.scene.traverse(object => {
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        keep(mesh.geometry);
        const far = isFar(mesh);
        mesh.material = far ? farMaterial : roomMaterial;
        if (far) return;
        const position = mesh.geometry.attributes.position;
        const index = mesh.geometry.index;
        for (let i = 0, count = index ? index.count : position.count; i < count; i++) {
            corner.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
            solid.push(corner.x, corner.y, corner.z);
        }
    });
    let bvh: CinemaRayBvh | null = null;
    const rays = (): CinemaRayBvh => (bvh ??= buildCinemaRayBvh(solid));

    // Le ciel : une grande boule de la couleur du monde du rendu, passée par la même courbe que le reste.
    scene.add(new Mesh(keep(new SphereGeometry(2400, 16, 8)), keep(new ShaderMaterial({
        vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: SKY_FRAGMENT,
        uniforms: { sky: { value: new Color(meta.world[0], meta.world[1], meta.world[2]) } },
        side: BackSide,
        depthWrite: false,
    }))));

    // L'écran : un trou transparent dans la toile, par où l'on voit la vidéo placée dessous.
    const hole = keep(new ShaderMaterial({
        vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
        blending: NoBlending,
        side: DoubleSide,
    }));
    // Les cadres des affiches sont rendus en blanc lumineux (le Wrapped y pose les affiches du membre) : ici, éteints.
    const dark = keep(new MeshBasicMaterial({ color: FRAME_DARK, side: DoubleSide, toneMapped: false }));
    for (const [name, corners] of Object.entries(meta.frames)) {
        scene.add(new Mesh(keep(frameGeometry(corners)), name === 'screen' ? hole : dark));
    }

    // Repère de visée : un anneau posé sur la surface.
    const aimMaterial = keep(new MeshBasicMaterial({ color: AIM_OK, transparent: true, opacity: 0.9, depthTest: false, side: DoubleSide, toneMapped: false }));
    const aimRing = new Mesh(keep(new RingGeometry(0.13, 0.19, 40)), aimMaterial);
    aimRing.renderOrder = 10;
    aimRing.visible = false;
    scene.add(aimRing);

    const camera = new PerspectiveCamera(50, 16 / 9, 0.05, 3000);
    const screenCenter = cinemaCenter(meta.frames.screen);

    // --- Lumières ---
    const dim = CINEMA_ROOM_DIM[meta.room];
    const houseTargets: Record<CinemaRoomLights, number> = { film: dim, pause: dim + (1 - dim) * 0.55, house: 1 };
    let houseTarget = 1;
    const screenTarget = new Color().copy(SCREEN_NEUTRAL);
    // Couleur moyenne de l'image. Impossible sur une vidéo protégée : la lumière de l'écran reste neutre.
    const sampler = document.createElement('canvas');
    sampler.width = 8;
    sampler.height = 4;
    const samplerContext = video ? sampler.getContext('2d', { willReadFrequently: true }) : null;
    let canSample = Boolean(samplerContext);
    // Part de l'écran couverte par l'image : un film en 4/3 sur un écran large n'en éclaire qu'une
    // partie, les bandes noires n'émettent rien. La lumière, elle, a été cuite pour l'écran plein.
    const coverage = () => {
        const aspect = videoAspect(video);
        return aspect ? Math.min(aspect, meta.aspect.screen) / Math.max(aspect, meta.aspect.screen) : 1;
    };
    const sample = () => {
        if (!canSample || !samplerContext || !video || video.readyState < 2) return;
        try {
            samplerContext.drawImage(video, 0, 0, 8, 4);
            const { data } = samplerContext.getImageData(0, 0, 8, 4);
            let r = 0, g = 0, b = 0;
            for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
            const pixels = data.length / 4 * 255;
            screenTarget.setRGB(r / pixels, g / pixels, b / pixels, SRGBColorSpace).multiplyScalar(SCREEN_GAIN * coverage());
            request();
        } catch {
            canSample = false;
            screenTarget.copy(SCREEN_NEUTRAL).multiplyScalar(coverage());
        }
    };
    const sampleTimer = window.setInterval(() => { if (video && !video.paused && !document.hidden) sample(); }, 180);
    const onSeeked = () => sample();
    video?.addEventListener('seeked', onSeeked);

    let width = 0, height = 0, frame = 0, lastPaint = 0, lastTick = 0;
    let eye: CinemaVec3 = firstEye;
    /** Regard libre (on regarde autour de soi) ou regard sur l'écran. */
    let free: { yaw: number; pitch: number } | null = null;
    let view: CinemaView = cinemaWatchView(meta, eye, 16 / 9);
    let flight: { from: CinemaView; start: number } | null = null;
    let dirty = true;
    const aspect = () => (width > 0 && height > 0 ? width / height : 16 / 9);
    const goal = (): CinemaView => (free ? cinemaLookView(eye, free.yaw, free.pitch) : cinemaWatchView(meta, eye, aspect()));
    const applyView = () => {
        camera.aspect = aspect();
        camera.fov = view.fov;
        camera.position.set(view.eye[0], view.eye[1], view.eye[2]);
        camera.lookAt(view.target[0], view.target[1], view.target[2]);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        if (width > 0) onScreen(cinemaVideoTransform(meta, view, width, height));
        dirty = true;
    };
    const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    function request() {
        if (!frame && !disposed) frame = requestAnimationFrame(tick);
    }
    const fly = (instant: boolean) => {
        if (instant || reducedMotion() || width === 0) {
            flight = null;
            view = goal();
            applyView();
        } else {
            flight = { from: view, start: performance.now() };
        }
        request();
    };
    // On ne peint que quand le point de vue, le repère ou les lumières changent.
    function tick(now: number) {
        frame = 0;
        if (disposed || width === 0) return;
        if (!flight && !dirty && now - lastPaint < IDLE_FRAME_MS) { request(); return; }
        const dt = Math.min(0.1, (now - (lastTick || now)) / 1000);
        lastTick = now;
        if (flight) {
            const t = Math.min(1, (now - flight.start) / FLIGHT_MS);
            const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            view = mixCinemaView(flight.from, goal(), eased);
            if (t >= 1) { flight = null; view = goal(); }
            applyView();
        }
        let moving = Boolean(flight);
        const gap = houseTarget - houseLevel.value;
        if (Math.abs(gap) > 0.001) {
            // Une vraie salle : la lumière baisse à vitesse constante, elle ne « saute » pas.
            const step = (gap < 0 ? DIM_SPEED : RAISE_SPEED) * dt;
            houseLevel.value = Math.abs(gap) <= step ? houseTarget : houseLevel.value + Math.sign(gap) * step;
            moving = true;
        }
        const colorGap = Math.abs(screenColor.r - screenTarget.r) + Math.abs(screenColor.g - screenTarget.g) + Math.abs(screenColor.b - screenTarget.b);
        if (colorGap > 0.003) {
            screenColor.lerp(screenTarget, 1 - Math.exp(-dt * COLOR_SPEED));
            moving = true;
        }
        renderer.render(scene, camera);
        lastPaint = now;
        dirty = false;
        if (moving) request(); else lastTick = 0;
    }

    // Le centre de l'écran et quatre points vers ses coins : on doit tous les voir pour s'installer là.
    const screenProbes: CinemaVec3[] = [screenCenter, ...meta.frames.screen.map((point): CinemaVec3 => [
        screenCenter[0] + (point[0] - screenCenter[0]) * 0.8, screenCenter[1] + (point[1] - screenCenter[1]) * 0.8,
        screenCenter[2] + (point[2] - screenCenter[2]) * 0.8,
    ])];
    /** Rien entre cet œil et l'écran ? */
    const seesScreen = (at: CinemaVec3): boolean => screenProbes.every(probe => {
        const toward: [number, number, number] = [probe[0] - at[0], probe[1] - at[1], probe[2] - at[2]];
        const distance = Math.hypot(toward[0], toward[1], toward[2]);
        return !rays().cast(at, [toward[0] / distance, toward[1] / distance, toward[2] / distance], 0.05, distance - 0.08);
    });
    const direction = new Vector3();
    const underPointer = (x: number, y: number): { hit: CinemaRayHit; ray: Vector3 } | null => {
        direction.set(x / width * 2 - 1, 1 - y / height * 2, 0.5).unproject(camera).sub(camera.position).normalize();
        const hit = rays().cast(camera.position.toArray(), direction.toArray(), 0.05);
        return hit ? { hit, ray: direction } : null;
    };

    return {
        resize(nextWidth, nextHeight) {
            if (nextWidth <= 0 || nextHeight <= 0 || (nextWidth === width && nextHeight === height)) return;
            width = nextWidth;
            height = nextHeight;
            renderer.setSize(width, height, false);
            // Le point de vue dépend du format de l'image : on le recalcule, sans vol.
            if (!flight) view = goal();
            applyView();
            request();
        },
        watch(nextEye, instant = false) {
            eye = nextEye;
            free = null;
            aimRing.visible = false;
            fly(instant);
        },
        explore() {
            free = cinemaLookAngles(eye, screenCenter);
            fly(false);
        },
        look(dx, dy) {
            if (!free) return;
            // Glisser déplace le décor avec le doigt : on tourne la tête dans l'autre sens.
            free = { yaw: free.yaw - dx * LOOK_SPEED, pitch: Math.min(1.25, Math.max(-1.25, free.pitch + dy * LOOK_SPEED)) };
            flight = null;
            view = goal();
            applyView();
            request();
        },
        lights(level) {
            houseTarget = houseTargets[level];
            // À l'arrêt, on garde la couleur de l'image figée ; sans image lisible, un écran neutre.
            if (level !== 'film') sample();
            request();
        },
        aim(x, y) {
            if (width === 0) return null;
            const found = underPointer(x, y);
            if (!found) {
                if (aimRing.visible) { aimRing.visible = false; dirty = true; request(); }
                return null;
            }
            const { hit, ray } = found;
            const normal: [number, number, number] = [...hit.normal];
            // Surface vue de dos (matière à deux faces) : sa vraie face est tournée vers nous.
            if (normal[0] * ray.x + normal[1] * ray.y + normal[2] * ray.z > 0) { normal[0] = -normal[0]; normal[1] = -normal[1]; normal[2] = -normal[2]; }
            const spot = cinemaSpotEye(meta, hit.point, normal);
            const valid = spot && seesScreen(spot) ? spot : null;
            aimRing.position.set(hit.point[0] + normal[0] * 0.01, hit.point[1] + normal[1] * 0.01, hit.point[2] + normal[2] * 0.01);
            aimRing.lookAt(hit.point[0] + normal[0], hit.point[1] + normal[1], hit.point[2] + normal[2]);
            aimMaterial.color.copy(valid ? AIM_OK : AIM_NO);
            aimRing.visible = true;
            dirty = true;
            request();
            return valid;
        },
        clearAim() {
            if (!aimRing.visible) return;
            aimRing.visible = false;
            dirty = true;
            request();
        },
        dispose() {
            if (frame) cancelAnimationFrame(frame);
            window.clearInterval(sampleTimer);
            video?.removeEventListener('seeked', onSeeked);
            release();
        },
    };
}
