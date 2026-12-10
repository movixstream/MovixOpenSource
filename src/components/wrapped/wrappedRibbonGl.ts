/**
 * Rendu des rubans du Wrapped : un seul dessin par image, fait par la carte
 * graphique (WebGL), sur une petite image qu'on agrandit ensuite. Les rubans
 * sont flous par nature : la petite taille ne se voit pas, et le téléphone ne
 * chauffe pas.
 */
import { WRAPPED_RIBBON_RIPPLES, WRAPPED_RIBBON_RIPPLE_S, type WrappedRibbonShape, type WrappedRibbonTouch } from '@/utils/wrappedRibbons';

const VERTEX = 'attribute vec2 aPosition; void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }';

const FRAGMENT = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uPhase;
uniform vec4 uShapeA; // arcs, spirale, rubans par écran, largeur du ruban
uniform vec4 uShapeB; // centre x, centre y, écrasement x, écrasement y
uniform vec4 uShapeC; // sens des bandes, présence en haut, présence en bas, portée
uniform vec3 uColors[6];
uniform vec4 uTouch;  // x, y, rubans montrés sous le doigt, tourbillon
uniform vec2 uDrag;
uniform vec4 uRipples[${WRAPPED_RIBBON_RIPPLES}]; // x, y, âge, force
uniform float uPulse;
uniform vec2 uTilt;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// Un jeu de rubans : la couleur et l'opacité au point w. Coupe d'un ruban, d'un bord à l'autre :
// profond, vif, lumière, cœur clair, accent, reflet irisé.
vec4 ribbons(vec2 w, vec2 center, float count, float phase, float width) {
    vec2 around = (w - center) * uShapeB.zw;
    vec2 along = vec2(cos(uShapeC.x), sin(uShapeC.x));
    float bands = dot(w - center * 0.3, along) + 0.09 * sin(dot(w, vec2(-along.y, along.x)) * 5.0 + uTime * 0.4);
    float field = mix(bands, length(around), uShapeA.x) * count + uShapeA.y * atan(around.y, around.x) / 6.2831853 - phase;
    float x = fract(field) / width;
    float alpha = smoothstep(0.0, 0.2, x) * smoothstep(1.0, 0.8, x);
    vec3 color = mix(uColors[0], uColors[1], smoothstep(0.04, 0.24, x));
    color = mix(color, uColors[2], smoothstep(0.24, 0.4, x));
    color = mix(color, uColors[3], smoothstep(0.4, 0.5, x));
    color = mix(color, uColors[4], smoothstep(0.5, 0.64, x));
    color = mix(color, uColors[5], smoothstep(0.66, 0.84, x));
    color = mix(color, uColors[0], smoothstep(0.86, 1.0, x));
    return vec4(color, alpha);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uRes;
    uv.y = 1.0 - uv.y;
    vec2 p = vec2((uv.x - 0.5) * uRes.x / uRes.y, uv.y - 0.5);
    vec2 q = p + uTilt * 0.05;
    float ring = 0.0;

    // Les ondes des taps : un front qui s'éloigne, pousse les rubans et les allume sur son passage.
    for (int i = 0; i < ${WRAPPED_RIBBON_RIPPLES}; i++) {
        vec4 ripple = uRipples[i];
        if (ripple.w > 0.0) {
            vec2 away = q - ripple.xy;
            float distance = length(away) + 0.0001;
            float front = distance - ripple.z * 0.8;
            float life = max(0.0, 1.0 - ripple.z / ${WRAPPED_RIBBON_RIPPLE_S.toFixed(2)});
            q += away / distance * sin(front * 30.0) * exp(-abs(front) * 8.0) * ripple.w * life * 0.045;
            ring = max(ring, exp(-abs(front) * 6.0) * life * min(1.0, ripple.w));
        }
    }

    // Le doigt : il tire les rubans (gelée), puis les enroule (tourbillon de l'appui long).
    vec2 finger = q - uTouch.xy;
    float near = dot(finger, finger);
    q -= uDrag * exp(-near / 0.06);
    finger = q - uTouch.xy;
    float turn = uTouch.w * exp(-near / 0.07);
    float s = sin(turn), c = cos(turn);
    q = uTouch.xy + vec2(c * finger.x - s * finger.y, s * finger.x + c * finger.y);

    // Les rubans ondulent tout seuls : rien n'est jamais tout à fait droit ni immobile.
    vec2 w = q + 0.065 * vec2(sin(q.y * 4.1 + uTime * 0.55) + 0.5 * sin(q.y * 9.3 - uTime * 0.31), cos(q.x * 3.7 - uTime * 0.47));
    // Deux jeux de rubans : les grands devant, d'autres plus larges et plus sourds derrière, à leur propre rythme.
    vec4 front = ribbons(w, uShapeB.xy, uShapeA.z, uPhase, uShapeA.w + uPulse * 0.05);
    vec4 back = ribbons(w * 0.9 + vec2(0.07, -0.05), uShapeB.xy + vec2(0.3, -0.22), uShapeA.z * 0.56, uPhase * 0.62 + 0.37, min(0.96, uShapeA.w * 1.2));
    // Derrière, la couleur vive domine : à demi transparents, les tons clairs vireraient au gris.
    back.rgb = mix(back.rgb, uColors[1], 0.6);
    back.a *= 0.55;
    float alpha = front.a + back.a * (1.0 - front.a);
    vec3 color = (front.rgb * front.a + back.rgb * back.a * (1.0 - front.a)) / max(alpha, 0.0001);

    // Les rubans vivent en haut et en bas ; le milieu reste sombre pour le texte, sauf sous le doigt.
    float edge = uv.y + 0.03 * sin(p.x * 5.0 + uTime * 0.3);
    float shown = max(smoothstep(uShapeC.w, 0.0, edge) * uShapeC.y, smoothstep(1.0 - uShapeC.w, 1.0, edge) * uShapeC.z);
    vec2 reach = p - uTouch.xy;
    shown = min(1.0, max(max(shown, uTouch.z * exp(-dot(reach, reach) / 0.075)), ring));
    alpha *= shown * (0.94 + uPulse * 0.06);
    color *= 1.0 + uPulse * 0.22;
    // Un grain infime casse les marches de couleur des dégradés sombres.
    color += (hash(gl_FragCoord.xy + uTime) - 0.5) / 96.0;
    gl_FragColor = vec4(clamp(color, 0.0, 1.0) * alpha, alpha);
}`;

export type WrappedRibbonFrame = {
    time: number;
    phase: number;
    shape: WrappedRibbonShape;
    colors: number[];
    touch: WrappedRibbonTouch;
    pulse: number;
    tilt: { x: number; y: number };
};

export type WrappedRibbonGl = {
    canvas: HTMLCanvasElement;
    resize: (width: number, height: number) => void;
    /** @returns `false` si le dessin n'a pas pu se faire (contexte graphique perdu). */
    draw: (frame: WrappedRibbonFrame) => boolean;
    dispose: () => void;
};

const UNIFORMS = ['uRes', 'uTime', 'uPhase', 'uShapeA', 'uShapeB', 'uShapeC', 'uColors', 'uTouch', 'uDrag', 'uRipples', 'uPulse', 'uTilt'] as const;

function build(gl: WebGLRenderingContext) {
    const compile = (type: number, source: string) => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
        gl.deleteShader(shader);
        return null;
    };
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    // Vieux téléphones sans grande précision dans les fragments : la précision moyenne suffit pour quelques minutes.
    const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT) ?? compile(gl.FRAGMENT_SHADER, FRAGMENT.replace('precision highp float;', 'precision mediump float;'));
    const program = gl.createProgram();
    if (!vertex || !fragment || !program) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    // Un seul grand triangle couvre l'écran.
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const locations = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)])) as Record<typeof UNIFORMS[number], WebGLUniformLocation | null>;
    return { program, locations };
}

/** @returns `null` si le navigateur n'a pas de rendu graphique : le fond reste alors tel qu'il était. */
export function createWrappedRibbonGl(): WrappedRibbonGl | null {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return null;
    let built = build(gl);
    if (!built) return null;
    const lost = (event: Event) => { event.preventDefault(); built = null; };
    const restored = () => { built = build(gl); };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    const ripples = new Float32Array(WRAPPED_RIBBON_RIPPLES * 4);

    return {
        canvas,
        resize(width, height) {
            if (canvas.width !== width) canvas.width = width;
            if (canvas.height !== height) canvas.height = height;
        },
        draw({ time, phase, shape, colors, touch, pulse, tilt }) {
            if (!built || gl.isContextLost()) return false;
            const u = built.locations;
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.uniform2f(u.uRes, canvas.width, canvas.height);
            // Le temps repart de zéro toutes les dix minutes environ : les sinus gardent leur précision.
            gl.uniform1f(u.uTime, time % 628.318);
            gl.uniform1f(u.uPhase, phase % 1024);
            gl.uniform4f(u.uShapeA, shape.radial, shape.spiral, shape.freq, shape.duty);
            gl.uniform4f(u.uShapeB, shape.centerX, shape.centerY, shape.stretchX, shape.stretchY);
            gl.uniform4f(u.uShapeC, shape.angle, shape.top, shape.bottom, shape.reach);
            gl.uniform3fv(u.uColors, colors);
            gl.uniform4f(u.uTouch, touch.x, touch.y, touch.reveal, touch.twist);
            gl.uniform2f(u.uDrag, touch.dragX, touch.dragY);
            ripples.fill(0);
            touch.ripples.forEach((ripple, index) => ripples.set([ripple.x, ripple.y, ripple.age, ripple.amp], index * 4));
            gl.uniform4fv(u.uRipples, ripples);
            gl.uniform1f(u.uPulse, pulse);
            gl.uniform2f(u.uTilt, tilt.x, tilt.y);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            return true;
        },
        dispose() {
            canvas.removeEventListener('webglcontextlost', lost);
            canvas.removeEventListener('webglcontextrestored', restored);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        },
    };
}
