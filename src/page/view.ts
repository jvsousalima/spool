/** The part on the plate of the printer. */
import {
  AmbientLight, BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, Plane, Points, PointsMaterial, Quaternion, Matrix4, Scene, Vector3, WebGLRenderer, LineSegments, LineBasicMaterial, ExtrudeGeometry, Shape,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Turn } from '../engine/mesh';

const PLATE = 256;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const ease = (t: number) => 1 - (1 - t) ** 3;

export class View {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 5, 4000);
  private readonly controls: OrbitControls;
  /** Holds the part, in the middle of the plate. */
  private readonly holder = new Group();
  private readonly spin = new Group();
  private readonly cut = new Plane(new Vector3(0, 0, -1), 1e6);
  private readonly skin = new MeshStandardMaterial({ roughness: 0.55, metalness: 0, flatShading: true, clippingPlanes: [this.cut] });
  private readonly inside = new MeshBasicMaterial({ side: BackSide, clippingPlanes: [this.cut] });
  private readonly dots = new PointsMaterial({ clippingPlanes: [this.cut], depthTest: false, transparent: true, opacity: 0.8 });
  private readonly plate = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ color: '#2a353c', roughness: 0.9 }));
  private readonly net = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: '#55656f' }));
  private side = PLATE;
  private geometry = new BufferGeometry();
  private points = new Points(new BufferGeometry(), this.dots);
  private readonly layerSize = { value: 0.2 };
  private colour = new Color('#f2701d');
  private low = [0, 0, 0];
  private high = [1, 1, 1];
  private moves: ((now: number) => boolean)[] = [];
  private asked = false;
  height = 1;

  constructor(private readonly box: HTMLElement, private readonly grows: (part: number) => void) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    box.prepend(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !calm.matches;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.enableZoom = false;
    // The wheel scrolls the page. With Ctrl, or two fingers, it goes closer.
    this.renderer.domElement.addEventListener('wheel', (event) => { this.controls.enableZoom = event.ctrlKey; }, { capture: true, passive: true });
    this.controls.touches = { ONE: 0, TWO: 2 } as never;
    this.controls.addEventListener('change', () => this.draw());

    this.scene.add(new HemisphereLight('#ffffff', '#5b6b75', 1.5), new AmbientLight('#ffffff', 0.35));
    const sun = new DirectionalLight('#ffffff', 2.4);
    sun.position.set(-160, -260, 340);
    const back = new DirectionalLight('#ffffff', 0.7);
    back.position.set(260, 200, 120);
    this.scene.add(sun, back);

    this.net.position.z = -0.1;
    this.plate.position.z = -4.15;
    this.scene.add(this.plate, this.net);

    // The lines of the layers, like the ones that the printer leaves.
    this.skin.onBeforeCompile = (shader) => {
      shader.uniforms.layerSize = this.layerSize;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float up;').replace('#include <begin_vertex>', '#include <begin_vertex>\nup = position.z;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float up;\nuniform float layerSize;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float turnOf = up / layerSize;
          float wide = fwidth(turnOf);
          // Far away the lines would only shimmer.
          diffuseColor.rgb *= 1.0 - 0.16 * smoothstep(0.55, 1.0, abs(fract(turnOf) * 2.0 - 1.0)) * (1.0 - smoothstep(0.25, 0.7, wide));`);
    };
    this.spin.add(new Mesh(this.geometry, this.skin), new Mesh(this.geometry, this.inside), this.points);
    this.holder.add(this.spin);
    this.scene.add(this.holder);
    new ResizeObserver(() => this.fit()).observe(box);
    this.fit();
  }

  private fit() {
    const { clientWidth: wide, clientHeight: tall } = this.box;
    if (!wide || !tall) return;
    this.renderer.setSize(wide, tall, false);
    this.camera.aspect = wide / tall;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  /** Draws once, however many times it is asked for before the next frame. */
  draw() {
    if (this.asked) return;
    this.asked = true;
    requestAnimationFrame((now) => {
      this.asked = false;
      this.moves = this.moves.filter((move) => move(now));
      const more = this.controls.enableDamping && this.controls.update();
      this.renderer.render(this.scene, this.camera);
      if (this.moves.length || more) this.draw();
    });
  }

  private animate(long: number, step: (part: number) => void) {
    if (calm.matches || document.hidden) { step(1); this.draw(); return; }
    let began = 0;
    this.moves = [(now) => {
      began ||= now;
      const part = Math.min(1, (now - began) / long);
      step(part);
      return part < 1;
    }];
    this.draw();
  }

  paint(colour: string) {
    this.colour = new Color(colour);
    this.dress();
  }

  private dress() {
    const marked = this.points.visible && this.points.geometry.getAttribute('position')?.count;
    const colour = marked ? new Color('#c9d2d7') : this.colour;
    this.skin.color = colour;
    // Where it is cut, the inside shows as a flat colour.
    this.inside.color = colour.clone().lerp(new Color('#ffffff'), 0.45);
    this.draw();
  }

  /** A piece of the plate a little bigger than the part, in squares of 2 cm. */
  private lay(widest: number) {
    this.side = Math.min(PLATE, Math.max(100, Math.ceil((widest * 1.15 + 36) / 20) * 20));
    const half = this.side / 2, r = this.side / 22;
    const shape = new Shape().moveTo(-half + r, -half).lineTo(half - r, -half).quadraticCurveTo(half, -half, half, -half + r).lineTo(half, half - r).quadraticCurveTo(half, half, half - r, half).lineTo(-half + r, half).quadraticCurveTo(-half, half, -half, half - r).lineTo(-half, -half + r).quadraticCurveTo(-half, -half, -half + r, -half);
    this.plate.geometry.dispose();
    this.plate.geometry = new ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false });
    const grid: number[] = [];
    for (let at = 0; at < half - r; at += 20) for (const side of at ? [-at, at] : [0]) grid.push(side, -half + 2, 0, side, half - 2, 0, -half + 2, side, 0, half - 2, side, 0);
    this.net.geometry.dispose();
    this.net.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(grid), 3));
  }

  /** Puts a part on the plate. With `turn`, it goes from how it was to how it is now. */
  show(corners: Float32Array, faces: Uint32Array, turn?: Turn) {
    this.low = [Infinity, Infinity, Infinity];
    this.high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < corners.length; i++) {
      const axis = i % 3;
      if (corners[i]! < this.low[axis]!) this.low[axis] = corners[i]!;
      if (corners[i]! > this.high[axis]!) this.high[axis] = corners[i]!;
    }
    const [x, y] = [0, 1].map((axis) => (this.low[axis]! + this.high[axis]!) / 2) as [number, number];
    const floor = this.low[2]!;
    for (let i = 0; i < corners.length; i += 3) { corners[i]! -= x; corners[i + 1]! -= y; corners[i + 2]! -= floor; }
    this.height = this.high[2]! - floor;
    this.geometry.dispose();
    this.geometry = new BufferGeometry();
    this.geometry.setAttribute('position', new BufferAttribute(corners, 3));
    this.geometry.setIndex(new BufferAttribute(faces, 1));
    for (const child of this.spin.children) if (child !== this.points) (child as Mesh).geometry = this.geometry;
    this.mark([]);
    const widest = Math.max(this.high[0]! - this.low[0]!, this.high[1]! - this.low[1]!);
    // It keeps its plate while it turns, when there is room.
    if (!turn || widest > this.side - 10) this.lay(widest);
    if (turn) {
      const [a, b, c, d, e, f, g, h, i] = turn as [number, number, number, number, number, number, number, number, number];
      const back = new Quaternion().setFromRotationMatrix(new Matrix4().set(a, b, c, 0, d, e, f, 0, g, h, i, 0, 0, 0, 0, 1)).invert();
      this.slice(1);
      this.animate(700, (part) => {
        this.spin.quaternion.copy(back).slerp(new Quaternion(), ease(part));
        // It must not go through the plate while it turns.
        this.spin.position.z = Math.sin(part * Math.PI) * this.height * 0.4 + (1 - part) * this.height * 0.3;
      });
    } else {
      this.spin.quaternion.identity();
      this.spin.position.z = 0;
      this.look();
      this.animate(1400, (part) => this.slice(ease(part)));
    }
  }

  /** Puts the camera where the whole part is seen. */
  look() {
    const { side, height } = this, { aspect, fov } = this.camera;
    // The whole plate from corner to corner, and the part above it.
    const tall = Math.max((side * 1.5) / aspect, side * 0.62 + height * 0.8);
    const far = Math.min(1900, (tall / 2 / Math.tan((fov * Math.PI) / 360)) * 1.12 + side * 0.25);
    const middle = Math.max(0, height * 0.42 - side * 0.04);
    this.controls.target.set(0, 0, middle);
    this.camera.position.set(-0.52 * far, -0.76 * far, middle + 0.42 * far);
    this.controls.minDistance = far * 0.2;
    this.controls.maxDistance = far * 2.5;
    this.controls.update();
  }

  /** Shows the part up to this height, from 0 to 1. */
  slice(part: number) {
    this.cut.constant = part >= 1 ? 1e6 : part * this.height;
    this.grows(part);
    this.draw();
  }

  layers(size: number) { this.layerSize.value = size; this.draw(); }

  /** Shows places of the part, in the coordinates of the file. */
  mark(places: number[], serious = false) {
    const list = new Float32Array(places.length);
    const x = (this.low[0]! + this.high[0]!) / 2, y = (this.low[1]! + this.high[1]!) / 2, z = this.low[2]!;
    for (let i = 0; i < places.length; i += 3) { list[i] = places[i]! - x; list[i + 1] = places[i + 1]! - y; list[i + 2] = places[i + 2]! - z; }
    this.points.geometry.dispose();
    this.points.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(list, 3));
    this.dots.color = new Color(serious ? '#d4001a' : '#6a1fd0');
    this.dots.size = Math.max(0.5, Math.hypot(...this.high.map((high, axis) => high - this.low[axis]!)) / 130);
    this.points.visible = places.length > 0;
    this.dress();
  }
}
