import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { type AgentDef, type AgentId, ORCHESTRATOR, SUB_AGENTS } from '../sim/agents';
import type { Packet } from '../sim/engine';
import type { OfficeView, ViewRect } from '../view';
import { Avatar, type AgentStatus } from './avatar';

const DESK_RADIUS = 6.2;
const HOME_CAMERA = new THREE.Vector3(0, 13, 18.5);
const HOME_TARGET = new THREE.Vector3(0, 1.2, 0);

/** Pull the camera back on portrait screens so the whole ring of desks fits. */
function homeCamera(aspect: number): THREE.Vector3 {
  return HOME_CAMERA.clone().multiplyScalar(Math.min(2.1, Math.max(1, 1.05 / aspect)));
}

interface Link {
  tube: THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial>;
  curve: THREE.QuadraticBezierCurve3;
}

export class OfficeScene implements OfficeView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly avatars = new Map<AgentId, Avatar>();
  onAgentClick: (id: AgentId | null) => void = () => {};

  private readonly labels: CSS2DRenderer;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly links = new Map<AgentId, Link>();
  private readonly packetPool: THREE.Mesh[] = [];
  private readonly packetGroup = new THREE.Group();
  private readonly brain: THREE.Group;
  private readonly brainCore: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial>;
  private readonly dust: THREE.Points;
  private thinking = 0;
  private camGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private focused: AgentId | null = null;
  /** Screen point (px) the scene should be centred on, so UI panels don't cover it. */
  private viewCenter: { x: number; y: number } | null = null;
  private viewGoal: { x: number; y: number } | null = null;

  constructor(private readonly container: HTMLElement) {
    const { clientWidth: w, clientHeight: h } = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    this.labels.domElement.className = 'label-layer';
    container.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 200);
    this.camera.position.copy(homeCamera(w / h));
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(HOME_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 48;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.addEventListener('start', () => (this.camGoal = null));

    this.scene.background = new THREE.Color(0x05070f);
    this.scene.fog = new THREE.FogExp2(0x05070f, 0.028);

    this.buildLights();
    this.buildFloor();
    this.dust = this.buildDust();
    const { brain, core } = this.buildBrain();
    this.brain = brain;
    this.brainCore = core;
    this.buildAgents();
    this.scene.add(this.packetGroup);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.6, 0.5, 0.42);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.bindPointer();
    window.addEventListener('resize', () => this.resize());
  }

  private buildLights(): void {
    this.scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x10131f, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(8, 16, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const cam = key.shadow.camera;
    cam.left = cam.bottom = -14;
    cam.right = cam.top = 14;
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    const warm = new THREE.PointLight(ORCHESTRATOR.color, 7, 9, 1.8);
    warm.position.set(0, 4, 0);
    this.scene.add(warm);
  }

  private buildFloor(): void {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(40, 96),
      new THREE.MeshStandardMaterial({ color: 0x0a0f1c, metalness: 0.7, roughness: 0.35 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.PolarGridHelper(16, 12, 8, 96, 0x1d2a4a, 0x131c33);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    grid.position.y = 0.005;
    this.scene.add(grid);

    const neon = (radius: number, color: number, intensity: number) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius, 0.03, 8, 160),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.02;
      this.scene.add(ring);
    };
    neon(3.2, ORCHESTRATOR.color, 2.2);
    neon(9.6, 0x3d6bff, 1.6);
    neon(16, 0x24305a, 1.2);

    // Central dais for the orchestrator.
    const dais = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.7, 0.45, 64),
      new THREE.MeshStandardMaterial({ color: 0x141b2e, metalness: 0.6, roughness: 0.3 }),
    );
    dais.position.y = 0.225;
    dais.castShadow = dais.receiveShadow = true;
    this.scene.add(dais);
    const daisRim = new THREE.Mesh(
      new THREE.TorusGeometry(2.4, 0.035, 8, 96),
      new THREE.MeshStandardMaterial({ color: ORCHESTRATOR.color, emissive: ORCHESTRATOR.color, emissiveIntensity: 2 }),
    );
    daisRim.rotation.x = Math.PI / 2;
    daisRim.position.y = 0.45;
    this.scene.add(daisRim);

    // Glowing pillars around the edge of the office.
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x10172a, metalness: 0.5, roughness: 0.4 });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
      const color = SUB_AGENTS[i % SUB_AGENTS.length].color;
      const pillar = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 5, 0.5), pillarMat);
      body.position.y = 2.5;
      body.castShadow = true;
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 4.4, 0.52),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9 }),
      );
      strip.position.y = 2.5;
      pillar.add(body, strip);
      pillar.position.set(Math.cos(a) * 20, 0, Math.sin(a) * 20);
      pillar.lookAt(0, 0, 0);
      this.scene.add(pillar);
    }
  }

  private buildDust(): THREE.Points {
    const count = 700;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 2 + Math.random() * 18;
      const a = Math.random() * Math.PI * 2;
      positions.set([Math.cos(a) * r, Math.random() * 9, Math.sin(a) * r], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0x7aa2ff,
        size: 0.05,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(points);
    return points;
  }

  private buildBrain(): { brain: THREE.Group; core: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshStandardMaterial> } {
    const brain = new THREE.Group();
    brain.position.set(0, 4.3, 0);
    const color = ORCHESTRATOR.color;
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.42, 1),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2, flatShading: true }),
    );
    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.7, 1),
      new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.35 }),
    );
    brain.add(core, shell);
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.0 + i * 0.22, 0.012, 6, 96),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5, transparent: true, opacity: 0.8 }),
      );
      ring.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      ring.userData.spin = 0.3 + i * 0.25;
      brain.add(ring);
    }
    this.scene.add(brain);
    return { brain, core };
  }

  private buildAgents(): void {
    const boss = new Avatar(ORCHESTRATOR, { scale: 1.35 });
    boss.group.position.set(0, 0.45, 0);
    boss.group.rotation.y = 0;
    this.scene.add(boss.group);
    this.avatars.set('claude', boss);

    SUB_AGENTS.forEach((def: AgentDef, i) => {
      const a = (i / SUB_AGENTS.length) * Math.PI * 2 - Math.PI / 2;
      const avatar = new Avatar(def, { desk: true });
      avatar.group.position.set(Math.cos(a) * DESK_RADIUS, 0, Math.sin(a) * DESK_RADIUS);
      avatar.group.lookAt(0, 0, 0);
      avatar.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = true;
      });
      this.scene.add(avatar.group);
      this.avatars.set(def.id, avatar);

      const light = new THREE.PointLight(def.color, 2.2, 4, 2);
      light.position.set(0, 1.6, 1.1);
      avatar.group.add(light);

      const from = new THREE.Vector3(0, 4.3, 0);
      const to = avatar.group.position.clone().setY(2.1);
      const mid = from.clone().lerp(to, 0.5).setY(5.6);
      const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 48, 0.025, 6),
        new THREE.MeshBasicMaterial({
          color: def.color,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      tube.visible = false;
      this.scene.add(tube);
      this.links.set(def.id, { tube, curve });
    });
  }

  private bindPointer(): void {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      const rect = el.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hit = ray.intersectObjects(this.scene.children, true).find((h) => h.object.userData.agentId);
      this.onAgentClick(hit ? (hit.object.userData.agentId as AgentId) : null);
    });
  }

  setStatus(id: AgentId, status: AgentStatus, text?: string): void {
    this.avatars.get(id)?.setStatus(status, text);
  }

  setName(id: AgentId, name: string): void {
    this.avatars.get(id)?.setName(name);
  }

  setThinking(on: boolean): void {
    this.thinking = on ? 1 : 0;
  }

  /** Show delegation beams for busy agents and packets in flight. */
  updateFlow(activeAgents: Set<AgentId>, packets: Pick<Packet, 'agent' | 'direction' | 'progress'>[]): void {
    for (const [id, link] of this.links) {
      link.tube.visible = activeAgents.has(id);
    }
    while (this.packetPool.length < packets.length) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 16, 16),
        new THREE.MeshStandardMaterial({ emissiveIntensity: 3.5 }),
      );
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 16, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      mesh.add(halo);
      this.packetGroup.add(mesh);
      this.packetPool.push(mesh);
    }
    this.packetPool.forEach((mesh, i) => {
      const p = packets[i];
      mesh.visible = !!p;
      if (!p) return;
      const link = this.links.get(p.agent)!;
      const eased = p.progress * p.progress * (3 - 2 * p.progress);
      link.curve.getPoint(p.direction === 'out' ? eased : 1 - eased, mesh.position);
      // Outgoing tasks glow in the orchestrator colour; reports return in the agent colour.
      const color = p.direction === 'out' ? ORCHESTRATOR.color : link.tube.material.color.getHex();
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.color.setHex(color);
      mat.emissive.setHex(color);
      ((mesh.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(color);
      mesh.scale.setScalar(1 + Math.sin(p.progress * Math.PI) * 0.4);
    });
  }

  focusAgent(id: AgentId | null): void {
    this.avatars.get(this.focused as AgentId)?.setHighlighted(false);
    this.focused = id;
    if (!id) {
      this.camGoal = { pos: homeCamera(this.camera.aspect), target: HOME_TARGET.clone() };
      return;
    }
    const avatar = this.avatars.get(id)!;
    avatar.setHighlighted(true);
    const p = avatar.group.position;
    if (id === 'claude') {
      this.camGoal = { pos: new THREE.Vector3(0, 6.5, 8.5), target: new THREE.Vector3(0, 2.2, 0) };
    } else {
      // Over-the-shoulder ¾ view: agent's back, its monitor, and the orchestrator beyond.
      const outward = p.clone().setY(0).normalize();
      const side = new THREE.Vector3(-outward.z, 0, outward.x);
      this.camGoal = {
        pos: p.clone().addScaledVector(outward, 3.6).addScaledVector(side, 2.6).setY(4.6),
        target: p.clone().addScaledVector(outward, -1).setY(1.2),
      };
    }
    this.controls.autoRotate = false;
  }

  setViewCenter(x: number, y: number): void {
    this.viewGoal = { x, y };
    this.viewCenter ??= { x, y };
  }

  private applyViewOffset(dt: number): void {
    if (!this.viewGoal || !this.viewCenter) return;
    const k = Math.min(1, dt * 3);
    this.viewCenter.x += (this.viewGoal.x - this.viewCenter.x) * k;
    this.viewCenter.y += (this.viewGoal.y - this.viewCenter.y) * k;
    const { clientWidth: w, clientHeight: h } = this.container;
    this.camera.setViewOffset(w, h, w / 2 - this.viewCenter.x, h / 2 - this.viewCenter.y, w, h);
  }

  setAutoRotate(on: boolean): void {
    this.controls.autoRotate = on && !this.focused;
  }

  setViewRect(r: ViewRect): void {
    this.setViewCenter((r.left + r.right) / 2, (r.top + r.bottom) / 2);
  }

  userPrompt(): void {
    /* the 3D office shows prompts through Claude's thinking animation */
  }

  settle(): void {
    /* packets and beams are derived from state each frame */
  }

  setVisible(on: boolean): void {
    this.renderer.domElement.style.display = on ? '' : 'none';
    this.labels.domElement.style.display = on ? '' : 'none';
    if (on) this.resize();
  }

  resetView(): void {
    this.focusAgent(null);
  }

  render(elapsed: number, dt: number): void {
    for (const a of this.avatars.values()) a.update(elapsed, dt);
    for (const [, link] of this.links) {
      if (link.tube.visible) link.tube.material.opacity = 0.35 + Math.sin(elapsed * 6) * 0.15;
    }

    const pulse = this.thinking ? 1.6 + Math.sin(elapsed * 9) * 0.9 : 1.1;
    this.brainCore.material.emissiveIntensity += (pulse - this.brainCore.material.emissiveIntensity) * Math.min(1, dt * 5);
    const spin = this.thinking ? 2.5 : 1;
    this.brain.rotation.y += dt * 0.4 * spin;
    this.brain.position.y = 4.3 + Math.sin(elapsed * 1.4) * 0.12;
    this.brain.children.forEach((c) => {
      if (c.userData.spin) {
        c.rotation.x += dt * c.userData.spin * spin;
        c.rotation.z += dt * c.userData.spin * 0.5 * spin;
      }
    });
    this.dust.rotation.y = elapsed * 0.02;
    this.dust.position.y = Math.sin(elapsed * 0.3) * 0.3;

    this.applyViewOffset(dt);
    if (this.camGoal) {
      const k = Math.min(1, dt * 2.5);
      this.camera.position.lerp(this.camGoal.pos, k);
      this.controls.target.lerp(this.camGoal.target, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.05) this.camGoal = null;
    }
    this.controls.update(dt);
    this.composer.render(dt);
    this.labels.render(this.scene, this.camera);
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    this.labels.setSize(w, h);
  }
}
