import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { AgentDef } from '../sim/agents';

export type AgentStatus = 'idle' | 'assigned' | 'working' | 'done' | 'thinking';

const STATUS_GLOW: Record<AgentStatus, number> = {
  idle: 0.35,
  assigned: 1.2,
  working: 2.2,
  done: 1.0,
  thinking: 2.6,
};

/** A hovering robot with its own desk, monitor and floating label. Faces local +Z. */
export class Avatar {
  readonly group = new THREE.Group();
  readonly robot = new THREE.Group();
  readonly headAnchor = new THREE.Object3D();
  status: AgentStatus = 'idle';

  private readonly accent: THREE.MeshStandardMaterial;
  private readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly head: THREE.Group;
  private readonly armL: THREE.Group;
  private readonly armR: THREE.Group;
  private readonly antennaTip: THREE.Mesh;
  private readonly labelEl: HTMLDivElement;
  private readonly bubbleEl: HTMLDivElement;
  private readonly screen?: DeskScreen;
  private glow = STATUS_GLOW.idle;
  private readonly phase = Math.random() * Math.PI * 2;

  constructor(readonly def: AgentDef, opts: { scale?: number; desk?: boolean } = {}) {
    const color = new THREE.Color(def.color);
    const shell = new THREE.MeshStandardMaterial({ color: 0xb9c3d6, metalness: 0.45, roughness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0b0f1a, metalness: 0.6, roughness: 0.2 });
    this.accent = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: this.glow, roughness: 0.4 });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.1, 32), dark);
    base.position.y = 0.35;
    const baseGlow = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.025, 8, 48), this.accent);
    baseGlow.rotation.x = Math.PI / 2;
    baseGlow.position.y = 0.32;

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.42, 8, 24), shell);
    body.position.y = 0.92;
    body.castShadow = true;
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.03, 8, 48), this.accent);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.86;
    const chest = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), this.accent);
    chest.position.set(0, 1.05, 0.297);

    this.head = new THREE.Group();
    this.head.position.y = 1.58;
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.27, 32, 24), shell);
    skull.castShadow = true;
    const visor = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.26, 6, 16), dark);
    visor.rotation.z = Math.PI / 2;
    visor.position.set(0, 0.02, 0.2);
    visor.scale.z = 0.7;
    const eyeGeo = new THREE.SphereGeometry(0.035, 12, 12);
    const eyeL = new THREE.Mesh(eyeGeo, this.accent);
    const eyeR = new THREE.Mesh(eyeGeo, this.accent);
    eyeL.position.set(-0.08, 0.03, 0.27);
    eyeR.position.set(0.08, 0.03, 0.27);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.18), dark);
    antenna.position.y = 0.33;
    this.antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), this.accent);
    this.antennaTip.position.y = 0.44;
    this.head.add(skull, visor, eyeL, eyeR, antenna, this.antennaTip);
    this.headAnchor.position.y = 2.15;

    this.armL = makeArm(shell, this.accent);
    this.armR = makeArm(shell, this.accent);
    this.armL.position.set(-0.36, 1.18, 0);
    this.armR.position.set(0.36, 1.18, 0);

    this.robot.add(base, baseGlow, body, belt, chest, this.head, this.armL, this.armR, this.headAnchor);
    this.robot.scale.setScalar(opts.scale ?? 1);
    this.group.add(this.robot);

    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.72, 64),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.02;
    this.ring.scale.setScalar(opts.scale ?? 1);
    this.group.add(this.ring);

    if (opts.desk) {
      this.screen = new DeskScreen(def);
      this.group.add(makeDesk(this.screen.texture, color));
    }

    // Raycast target: generous invisible hit box.
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 2.4), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 1.2;
    hit.userData.agentId = def.id;
    this.group.add(hit);

    this.labelEl = document.createElement('div');
    this.labelEl.className = 'agent-label';
    this.labelEl.dataset.agent = def.id;
    this.labelEl.style.setProperty('--agent', `#${color.getHexString()}`);
    this.labelEl.innerHTML = `<span class="dot"></span><span class="name"></span>`;
    this.labelEl.querySelector('.name')!.textContent = def.name;
    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'bubble';
    this.labelEl.prepend(this.bubbleEl);
    const label = new CSS2DObject(this.labelEl);
    label.position.y = 0.25;
    this.headAnchor.add(label);
  }

  setStatus(status: AgentStatus, text?: string): void {
    this.status = status;
    this.labelEl.dataset.status = status;
    if (text !== undefined) {
      this.bubbleEl.textContent = text;
      this.bubbleEl.classList.toggle('show', text.length > 0);
    }
  }

  update(elapsed: number, dt: number): void {
    const t = elapsed + this.phase;
    const busy = this.status === 'working' || this.status === 'thinking';
    this.glow += (STATUS_GLOW[this.status] - this.glow) * Math.min(1, dt * 4);
    this.accent.emissiveIntensity = this.glow * (busy ? 0.85 + 0.15 * Math.sin(t * 8) : 1);

    this.robot.position.y = Math.sin(t * 2) * 0.05 + (busy ? 0.04 : 0);
    this.head.rotation.y = busy ? Math.sin(t * 1.3) * 0.15 : Math.sin(t * 0.5) * 0.35;
    this.head.rotation.x = this.status === 'working' ? 0.18 : 0;

    const typing = this.status === 'working' ? Math.sin(t * 18) * 0.35 : 0;
    this.armL.rotation.x = -0.9 * (this.status === 'working' ? 1 : 0.1) + typing;
    this.armR.rotation.x = -0.9 * (this.status === 'working' ? 1 : 0.1) - typing;
    this.armL.rotation.z = 0.15;
    this.armR.rotation.z = -0.15;
    if (this.status === 'done') this.armR.rotation.x = -2.6 + Math.sin(t * 6) * 0.25;

    (this.antennaTip.material as THREE.MeshStandardMaterial).emissiveIntensity = this.glow;
    this.antennaTip.scale.setScalar(busy && Math.sin(t * 10) > 0 ? 1.4 : 1);

    const ringMat = this.ring.material;
    ringMat.opacity = 0.18 + this.glow * 0.18;
    this.ring.rotation.z = t * (busy ? 1.5 : 0.2);

    this.screen?.update(elapsed, this.status);
  }

  setName(name: string): void {
    this.labelEl.querySelector('.name')!.textContent = name;
  }

  setHighlighted(on: boolean): void {
    this.labelEl.classList.toggle('focused', on);
  }
}

function makeArm(shell: THREE.Material, accent: THREE.Material): THREE.Group {
  const arm = new THREE.Group();
  const limb = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.3, 4, 12), shell);
  limb.position.y = -0.2;
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), accent);
  hand.position.y = -0.42;
  arm.add(limb, hand);
  return arm;
}

function makeDesk(screenTex: THREE.Texture, color: THREE.Color): THREE.Group {
  const desk = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x1b2233, metalness: 0.4, roughness: 0.45 });
  const edge = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9 });

  const top = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.07, 0.75), wood);
  top.position.set(0, 0.78, 0.95);
  top.castShadow = top.receiveShadow = true;
  const strip = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.02, 0.02), edge);
  strip.position.set(0, 0.76, 0.57);
  const legGeo = new THREE.BoxGeometry(0.06, 0.76, 0.6);
  for (const x of [-0.78, 0.78]) {
    const leg = new THREE.Mesh(legGeo, wood);
    leg.position.set(x, 0.38, 0.95);
    leg.castShadow = true;
    desk.add(leg);
  }

  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.68, 0.04), wood);
  frame.position.set(0, 1.25, 1.2);
  frame.rotation.x = 0.12;
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(1.04, 0.6),
    new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }),
  );
  screen.position.set(0, 0, -0.022);
  screen.rotation.y = Math.PI;
  frame.add(screen);
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.08, 0.2), wood);
  stand.position.set(0, 0.9, 1.22);

  const keyboard = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.02, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x2a3348, emissive: color, emissiveIntensity: 0.25 }),
  );
  keyboard.position.set(0, 0.83, 0.75);

  desk.add(top, strip, frame, stand, keyboard);
  return desk;
}

/** Monitor texture: scrolling pseudo-code while working, agent badge when idle. */
class DeskScreen {
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly color: string;
  private lastDraw = -1;
  private lastStatus: AgentStatus | null = null;
  private readonly lines: { indent: number; segs: [number, string][] }[] = [];

  constructor(private readonly def: AgentDef) {
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 220;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.color = `#${new THREE.Color(def.color).getHexString()}`;
    const palette = [this.color, '#8be9fd', '#f1fa8c', '#ff79c6', '#6272a4', '#e6edf3'];
    for (let i = 0; i < 40; i++) {
      const segs: [number, string][] = [];
      const n = 1 + Math.floor(Math.random() * 4);
      for (let s = 0; s < n; s++) segs.push([20 + Math.random() * 70, palette[Math.floor(Math.random() * palette.length)]]);
      this.lines.push({ indent: Math.floor(Math.random() * 4), segs });
    }
  }

  update(elapsed: number, status: AgentStatus): void {
    const busy = status === 'working';
    if (!busy && status === this.lastStatus) return;
    if (busy && elapsed - this.lastDraw < 0.08) return;
    this.lastDraw = elapsed;
    this.lastStatus = status;
    const { ctx } = this;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = this.color;
    ctx.fillRect(0, 0, w, 18);
    ctx.fillStyle = '#070b14';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`${this.def.name.toUpperCase()} · ${status}`, 8, 13);

    if (busy) {
      const offset = Math.floor(elapsed * 12);
      for (let row = 0; row < 12; row++) {
        const line = this.lines[(row + offset) % this.lines.length];
        let x = 12 + line.indent * 18;
        for (const [len, col] of line.segs) {
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.9;
          ctx.fillRect(x, 28 + row * 16, len, 7);
          x += len + 8;
        }
      }
      ctx.globalAlpha = 1;
      if (Math.floor(elapsed * 3) % 2) {
        ctx.fillStyle = this.color;
        ctx.fillRect(12, h - 14, 10, 10);
      }
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = this.color;
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(status === 'done' ? '✓' : this.def.name, w / 2, h / 2 + 4);
      ctx.font = '14px sans-serif';
      ctx.fillStyle = '#8b98b3';
      ctx.fillText(this.def.role, w / 2, h / 2 + 32);
      ctx.textAlign = 'start';
    }
    this.texture.needsUpdate = true;
  }
}
