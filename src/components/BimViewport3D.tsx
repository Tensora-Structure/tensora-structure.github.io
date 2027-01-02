import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { GridSettings } from '../types';
import type {
  BimClash,
  BimColorMode,
  BimElement,
  BimLodLevel,
  BimMeasurePoint,
  BimModel,
  BimSectionCut,
  BimSectionProfile,
  BimViewPreset,
  Vec3,
} from '../bim/types';
import { CATEGORY_COLORS, computeStairFootprint, getStoreyColor } from '../bim/modelBuilder';

export interface BimFocusRequest {
  id: number;
  target: Vec3;
  position?: Vec3;
  radius?: number;
}

interface BimViewport3DProps {
  model: BimModel;
  gridSettings: GridSettings;
  hiddenElementIds: Set<string>;
  selectedElementId: string | null;
  onSelectElement: (id: string | null) => void;
  colorMode: BimColorMode;
  showEdges: boolean;
  showGrid: boolean;
  showSpaces: boolean;
  showClashMarkers: boolean;
  clashes: BimClash[];
  explodeFactor: number;
  sectionCut: BimSectionCut;
  projection: 'perspective' | 'orthographic';
  activeTool: 'select' | 'measure';
  measurePoints: BimMeasurePoint[];
  onAddMeasurePoint: (pt: BimMeasurePoint) => void;
  presetRequest: { id: number; preset: BimViewPreset | 'Fit' } | null;
  focusRequest: BimFocusRequest | null;
  onCameraSnapshot?: () => { position: Vec3; target: Vec3 } | null;
  cameraApiRef?: React.MutableRefObject<(() => { position: Vec3; target: Vec3 } | null) | null>;
  screenshotApiRef?: React.MutableRefObject<(() => string | null) | null>;
  exportModelRef?: React.MutableRefObject<THREE.Object3D | null>;
  showRebar?: boolean;
  showConnections?: boolean;
  showLevels?: boolean;
  xrayMode?: boolean;
  sunEnabled?: boolean;
  sunAzimuth?: number;
  sunElevation?: number;
  activePhaseMax?: number;
  targetLod?: BimLodLevel;
}

function getDesignRatioColor(ratio?: number): string {
  if (ratio === undefined || !Number.isFinite(ratio)) return '#94a3b8';
  if (ratio > 1.0) return '#ef4444';
  if (ratio > 0.9) return '#f97316';
  if (ratio > 0.7) return '#eab308';
  if (ratio > 0.5) return '#22c55e';
  return '#06b6d4';
}

function getMaterialColor(matType: BimElement['materialType']): string {
  switch (matType) {
    case 'Concrete': return '#cbd5e1';
    case 'Steel': return '#3b82f6';
    case 'Masonry': return '#f1c7a5';
    case 'Glass': return '#7dd3fc';
    case 'Timber': return '#b45309';
    case 'Space': return '#c084fc';
    case 'MEP': return '#0ea5e9';
    default: return '#94a3b8';
  }
}

/**
 * Builds a 2D THREE.Shape in local (X=ey, Y=ez) coordinates matching Tensora's exact section profiles.
 */
function buildProfileShape(prof?: BimSectionProfile): THREE.Shape {
  const shape = new THREE.Shape();
  const b = Math.max(0.02, prof?.width ?? 0.3);
  const h = Math.max(0.02, prof?.depth ?? 0.3);
  const hb = b * 0.5;
  const hh = h * 0.5;
  const kind = prof?.shape ?? 'Rectangular';

  if (kind === 'Circular') {
    shape.absarc(0, 0, hh, 0, Math.PI * 2, false);
    return shape;
  }
  if (kind === 'HollowCirc') {
    const r = hh;
    const t = Math.max(0.002, Math.min(r * 0.85, prof?.wallThickness ?? r * 0.14));
    shape.absarc(0, 0, r, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, Math.max(0.002, r - t), 0, Math.PI * 2, true);
    shape.holes.push(hole);
    return shape;
  }
  if (kind === 'HollowRect') {
    const t = Math.max(0.002, Math.min(Math.min(hb, hh) * 0.85, prof?.wallThickness ?? 0.008));
    shape.moveTo(-hh, -hb);
    shape.lineTo(hh, -hb);
    shape.lineTo(hh, hb);
    shape.lineTo(-hh, hb);
    shape.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-hh + t, -hb + t);
    hole.lineTo(-hh + t, hb - t);
    hole.lineTo(hh - t, hb - t);
    hole.lineTo(hh - t, -hb + t);
    hole.closePath();
    shape.holes.push(hole);
    return shape;
  }
  if (kind === 'I-Shape') {
    const tw = Math.max(0.003, Math.min(b * 0.6, prof?.webThickness ?? b * 0.08));
    const tf = Math.max(0.004, Math.min(h * 0.4, prof?.flangeThickness ?? h * 0.08));
    const htw = tw * 0.5;
    shape.moveTo(-hh, -hb);
    shape.lineTo(-hh + tf, -hb);
    shape.lineTo(-hh + tf, -htw);
    shape.lineTo(hh - tf, -htw);
    shape.lineTo(hh - tf, -hb);
    shape.lineTo(hh, -hb);
    shape.lineTo(hh, hb);
    shape.lineTo(hh - tf, hb);
    shape.lineTo(hh - tf, htw);
    shape.lineTo(-hh + tf, htw);
    shape.lineTo(-hh + tf, hb);
    shape.lineTo(-hh, hb);
    shape.closePath();
    return shape;
  }
  if (kind === 'Channel') {
    const tw = Math.max(0.003, Math.min(b * 0.5, prof?.webThickness ?? b * 0.12));
    const tf = Math.max(0.004, Math.min(h * 0.4, prof?.flangeThickness ?? h * 0.1));
    shape.moveTo(-hh, -hb);
    shape.lineTo(hh, -hb);
    shape.lineTo(hh, hb);
    shape.lineTo(hh - tf, hb);
    shape.lineTo(hh - tf, -hb + tw);
    shape.lineTo(-hh + tf, -hb + tw);
    shape.lineTo(-hh + tf, hb);
    shape.lineTo(-hh, hb);
    shape.closePath();
    return shape;
  }
  if (kind === 'Angle') {
    const t = Math.max(0.003, Math.min(Math.min(b, h) * 0.45, prof?.wallThickness ?? Math.min(b, h) * 0.12));
    shape.moveTo(-hh, -hb);
    shape.lineTo(hh, -hb);
    shape.lineTo(hh, -hb + t);
    shape.lineTo(-hh + t, -hb + t);
    shape.lineTo(-hh + t, hb);
    shape.lineTo(-hh, hb);
    shape.closePath();
    return shape;
  }

  // Rectangular (local X = depth h along ey, local Y = width b along ez)
  shape.moveTo(-hh, -hb);
  shape.lineTo(hh, -hb);
  shape.lineTo(hh, hb);
  shape.lineTo(-hh, hb);
  shape.closePath();
  return shape;
}

/**
 * Matches solver3D.ts computeMemberAxes basis exactly so 3D extruded orientations agree with analysis.
 */
function buildMemberBasis(start: Vec3, end: Vec3, rollAngleDeg = 0): { ex: THREE.Vector3; ey: THREE.Vector3; ez: THREE.Vector3; len: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ex = new THREE.Vector3(dx / len, dy / len, dz / len);
  const horiz = Math.hypot(dx, dz);
  let ey: THREE.Vector3;
  let ez: THREE.Vector3;
  if (horiz < 1e-6 * len) {
    const cy = dy >= 0 ? 1 : -1;
    ey = new THREE.Vector3(-cy, 0, 0);
    ez = new THREE.Vector3(0, 0, 1);
  } else {
    ez = new THREE.Vector3(-ex.z, 0, ex.x).normalize();
    ey = new THREE.Vector3().crossVectors(ez, ex).normalize();
  }
  if (Math.abs(rollAngleDeg) > 1e-6) {
    const rad = (rollAngleDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const eyRot = ey.clone().multiplyScalar(c).addScaledVector(ez, s);
    const ezRot = ey.clone().multiplyScalar(-s).addScaledVector(ez, c);
    ey = eyRot;
    ez = ezRot;
  }
  return { ex, ey, ez, len };
}

function disposeGroup(group: THREE.Group) {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh | THREE.LineSegments | THREE.Line;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
      else mesh.material.dispose();
    }
  });
  group.clear();
}

export default function BimViewport3D({
  model,
  gridSettings,
  hiddenElementIds,
  selectedElementId,
  onSelectElement,
  colorMode,
  showEdges,
  showGrid,
  showSpaces,
  showClashMarkers,
  clashes,
  explodeFactor,
  sectionCut,
  projection,
  activeTool,
  measurePoints,
  onAddMeasurePoint,
  presetRequest,
  focusRequest,
  cameraApiRef,
  screenshotApiRef,
  exportModelRef,
  showRebar = false,
  showConnections = true,
  showLevels = false,
  xrayMode = false,
  sunEnabled = false,
  sunAzimuth = 45,
  sunElevation = 48,
  activePhaseMax = 6,
  targetLod = 350,
}: BimViewport3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ name: string; category: string; badge?: string; x: number; y: number } | null>(null);

  // Refs for persistent Three.js objects
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const clashGroupRef = useRef<THREE.Group | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const levelsGroupRef = useRef<THREE.Group | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const pickablesRef = useRef<THREE.Mesh[]>([]);
  const clipPlanesRef = useRef<THREE.Plane[]>([]);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredMeshRef = useRef<THREE.Mesh | null>(null);

  // Keep latest callback/tool refs without recreating renderer
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const onSelectRef = useRef(onSelectElement);
  onSelectRef.current = onSelectElement;
  const onMeasureRef = useRef(onAddMeasurePoint);
  onMeasureRef.current = onAddMeasurePoint;

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL is unavailable in this browser.');
      return;
    }

    const w = Math.max(100, container.clientWidth);
    const h = Math.max(100, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x0f172a, 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef2f6');
    scene.fog = new THREE.Fog('#eef2f6', 120, 320);

    // CAD studio lighting (bright, crisp engineering readability matching Tensora's light UI)
    const hemi = new THREE.HemisphereLight('#ffffff', '#94a3b8', 0.95);
    scene.add(hemi);
    const dir1 = new THREE.DirectionalLight('#ffffff', 0.9);
    dir1.position.set(28, 45, 32);
    dir1.shadow.mapSize.set(1024, 1024);
    dir1.shadow.camera.near = 2;
    dir1.shadow.camera.far = 180;
    dir1.shadow.camera.left = -45;
    dir1.shadow.camera.right = 45;
    dir1.shadow.camera.top = 45;
    dir1.shadow.camera.bottom = -45;
    scene.add(dir1);
    sunLightRef.current = dir1;
    const dir2 = new THREE.DirectionalLight('#cbd5e1', 0.45);
    dir2.position.set(-25, 18, -22);
    scene.add(dir2);

    const persp = new THREE.PerspectiveCamera(42, w / h, 0.1, 800);
    persp.position.set(22, 16, 22);
    const aspect = w / h;
    const frustum = 20;
    const ortho = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      -300,
      800
    );
    ortho.position.copy(persp.position);

    const controls = new OrbitControls(persp, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.98;
    controls.target.set(6, 4, 4);
    controls.update();

    const modelGroup = new THREE.Group();
    const gridGroup = new THREE.Group();
    const clashGroup = new THREE.Group();
    const measureGroup = new THREE.Group();
    const levelsGroup = new THREE.Group();
    scene.add(gridGroup, levelsGroup, modelGroup, clashGroup, measureGroup);

    rendererRef.current = renderer;
    sceneRef.current = scene;
    perspCamRef.current = persp;
    orthoCamRef.current = ortho;
    activeCamRef.current = persp;
    controlsRef.current = controls;
    modelGroupRef.current = modelGroup;
    gridGroupRef.current = gridGroup;
    clashGroupRef.current = clashGroup;
    measureGroupRef.current = measureGroup;
    levelsGroupRef.current = levelsGroup;
    if (exportModelRef) exportModelRef.current = modelGroup;
    if (screenshotApiRef) {
      screenshotApiRef.current = () => {
        if (!rendererRef.current || !sceneRef.current || !activeCamRef.current) return null;
        rendererRef.current.render(sceneRef.current, activeCamRef.current);
        return rendererRef.current.domElement.toDataURL('image/png');
      };
    }

    if (cameraApiRef) {
      cameraApiRef.current = () => {
        const cam = activeCamRef.current;
        const ctl = controlsRef.current;
        if (!cam || !ctl) return null;
        return {
          position: { x: Number(cam.position.x.toFixed(2)), y: Number(cam.position.y.toFixed(2)), z: Number(cam.position.z.toFixed(2)) },
          target: { x: Number(ctl.target.x.toFixed(2)), y: Number(ctl.target.y.toFixed(2)), z: Number(ctl.target.z.toFixed(2)) },
        };
      };
    }

    const resize = () => {
      if (!container || !rendererRef.current) return;
      const cw = Math.max(100, container.clientWidth);
      const ch = Math.max(100, container.clientHeight);
      rendererRef.current.setSize(cw, ch);
      if (perspCamRef.current) {
        perspCamRef.current.aspect = cw / ch;
        perspCamRef.current.updateProjectionMatrix();
      }
      if (orthoCamRef.current) {
        const span = orthoCamRef.current.top - orthoCamRef.current.bottom;
        const asp = cw / ch;
        orthoCamRef.current.left = (-span * asp) / 2;
        orthoCamRef.current.right = (span * asp) / 2;
        orthoCamRef.current.updateProjectionMatrix();
      }
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(container);
    window.addEventListener('resize', resize);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      controlsRef.current?.update();
      if (activeCamRef.current && sceneRef.current && rendererRef.current) {
        rendererRef.current.render(sceneRef.current, activeCamRef.current);
      }
    };
    renderLoop();

    // Pointer picking & measuring
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    const getPointerHit = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      if (!activeCamRef.current) return null;
      raycaster.setFromCamera(ndc, activeCamRef.current);
      const rawHits = raycaster.intersectObjects(pickablesRef.current, true);
      const planes = clipPlanesRef.current;
      const hits = planes.length > 0
        ? rawHits.filter((h) => planes.every((pl) => pl.distanceToPoint(h.point) >= -1e-4))
        : rawHits;
      return { hits, ray: raycaster.ray, rect };
    };

    const resolvePickMesh = (obj: THREE.Object3D | null): THREE.Mesh | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur && !cur.userData?.bimId) cur = cur.parent;
      return cur ? (cur as THREE.Mesh) : null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPosRef.current = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerMove = (ev: PointerEvent) => {
      const res = getPointerHit(ev);
      if (!res) return;
      const first = res.hits[0];
      const nextMesh = first ? resolvePickMesh(first.object) : null;
      if (hoveredMeshRef.current && hoveredMeshRef.current !== nextMesh) {
        const oldMat = hoveredMeshRef.current.material as THREE.MeshStandardMaterial;
        if (hoveredMeshRef.current.userData.bimId !== hoveredMeshRef.current.userData.selectedId) {
          oldMat.emissive?.setHex(hoveredMeshRef.current.userData.baseEmissive ?? 0x000000);
        }
        hoveredMeshRef.current = null;
      }
      if (nextMesh && nextMesh.userData.bimId) {
        const mat = nextMesh.material as THREE.MeshStandardMaterial;
        if (mat.emissive) mat.emissive.setHex(0x1d4ed8);
        hoveredMeshRef.current = nextMesh;
        renderer.domElement.style.cursor = activeToolRef.current === 'measure' ? 'crosshair' : 'pointer';
        setHoverInfo({
          name: nextMesh.userData.bimName || nextMesh.userData.bimId,
          category: nextMesh.userData.bimCategory || '',
          badge: nextMesh.userData.bimBadge || undefined,
          x: ev.clientX - res.rect.left,
          y: ev.clientY - res.rect.top,
        });
      } else {
        renderer.domElement.style.cursor = activeToolRef.current === 'measure' ? 'crosshair' : 'grab';
        setHoverInfo(null);
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.button !== 0 || !pointerDownPosRef.current) return;
      const dist = Math.hypot(ev.clientX - pointerDownPosRef.current.x, ev.clientY - pointerDownPosRef.current.y);
      pointerDownPosRef.current = null;
      if (dist > 5) return; // drag/orbit, not click

      const res = getPointerHit(ev);
      if (!res) return;
      if (activeToolRef.current === 'measure') {
        if (res.hits.length > 0) {
          const p = res.hits[0].point;
          onMeasureRef.current({ x: p.x, y: p.y, z: p.z });
        } else {
          const pt = new THREE.Vector3();
          if (res.ray.intersectPlane(groundPlane, pt)) {
            onMeasureRef.current({ x: pt.x, y: pt.y, z: pt.z });
          }
        }
        return;
      }

      if (res.hits.length > 0) {
        const picked = resolvePickMesh(res.hits[0].object);
        const bimId = picked?.userData.bimId as string | undefined;
        onSelectRef.current(bimId || null);
      } else {
        onSelectRef.current(null);
      }
    };

    const onPointerLeave = () => {
      setHoverInfo(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      disposeGroup(modelGroup);
      disposeGroup(gridGroup);
      disposeGroup(clashGroup);
      disposeGroup(measureGroup);
      disposeGroup(levelsGroup);
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      if (cameraApiRef) cameraApiRef.current = null;
      if (screenshotApiRef) screenshotApiRef.current = null;
      if (exportModelRef) exportModelRef.current = null;
    };
  }, []);

  // Switch Perspective <-> Orthographic smoothly
  useEffect(() => {
    const renderer = rendererRef.current;
    const persp = perspCamRef.current;
    const ortho = orthoCamRef.current;
    const ctl = controlsRef.current;
    const container = containerRef.current;
    if (!renderer || !persp || !ortho || !ctl || !container) return;

    const prev = activeCamRef.current || persp;
    const target = ctl.target.clone();
    const pos = prev.position.clone();
    const dist = Math.max(2, pos.distanceTo(target));

    if (projection === 'orthographic') {
      const asp = Math.max(100, container.clientWidth) / Math.max(100, container.clientHeight);
      const frustumH = 2 * dist * Math.tan(THREE.MathUtils.degToRad(persp.fov * 0.5));
      ortho.left = (-frustumH * asp) / 2;
      ortho.right = (frustumH * asp) / 2;
      ortho.top = frustumH / 2;
      ortho.bottom = -frustumH / 2;
      ortho.position.copy(pos);
      ortho.zoom = 1;
      ortho.updateProjectionMatrix();
      ctl.object = ortho;
      activeCamRef.current = ortho;
    } else {
      persp.position.copy(pos);
      persp.updateProjectionMatrix();
      ctl.object = persp;
      activeCamRef.current = persp;
    }
    ctl.target.copy(target);
    ctl.update();
  }, [projection]);

  // Compute clipping planes from sectionCut sliders
  useEffect(() => {
    const bb = model.bbox;
    const planes: THREE.Plane[] = [];
    if (sectionCut.xEnabled) {
      const xVal = bb.min.x + (bb.max.x - bb.min.x + 1) * sectionCut.xValue - 0.5;
      planes.push(new THREE.Plane(new THREE.Vector3(sectionCut.xFlip ? 1 : -1, 0, 0), sectionCut.xFlip ? -xVal : xVal));
    }
    if (sectionCut.yEnabled) {
      const yVal = bb.min.y + (bb.max.y - bb.min.y + 1) * sectionCut.yValue - 0.5;
      planes.push(new THREE.Plane(new THREE.Vector3(0, sectionCut.yFlip ? 1 : -1, 0), sectionCut.yFlip ? -yVal : yVal));
    }
    if (sectionCut.zEnabled) {
      const zVal = bb.min.z + (bb.max.z - bb.min.z + 1) * sectionCut.zValue - 0.5;
      planes.push(new THREE.Plane(new THREE.Vector3(0, 0, sectionCut.zFlip ? 1 : -1), sectionCut.zFlip ? -zVal : zVal));
    }
    clipPlanesRef.current = planes;

    if (modelGroupRef.current) {
      modelGroupRef.current.traverse((obj) => {
        const m = (obj as THREE.Mesh | THREE.LineSegments).material;
        if (!m) return;
        const arr = Array.isArray(m) ? m : [m];
        arr.forEach((mat) => {
          mat.clippingPlanes = planes;
          mat.needsUpdate = true;
        });
      });
    }
  }, [sectionCut, model.bbox]);

  // Rebuild grid & axes helper
  useEffect(() => {
    const gridGroup = gridGroupRef.current;
    if (!gridGroup) return;
    disposeGroup(gridGroup);
    if (!showGrid) return;

    const bb = model.bbox;
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    const span = Math.max(
      24,
      Math.ceil(Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, (gridSettings.xLines || 3) * (gridSettings.xSpacing || 5)) * 1.8)
    );
    const grid = new THREE.GridHelper(span, Math.min(80, Math.max(12, Math.round(span))), '#94a3b8', '#cbd5e1');
    grid.position.set(cx, -0.005, cz);
    gridGroup.add(grid);

    const axes = new THREE.AxesHelper(Math.min(5, span * 0.2));
    axes.position.set(Math.min(0, bb.min.x - 1), 0.02, Math.min(0, bb.min.z - 1));
    gridGroup.add(axes);
  }, [showGrid, model.bbox, gridSettings.xLines, gridSettings.xSpacing]);

  // Update sun light & shadows
  useEffect(() => {
    const sun = sunLightRef.current;
    const renderer = rendererRef.current;
    if (!sun || !renderer) return;
    const az = THREE.MathUtils.degToRad(sunAzimuth);
    const el = THREE.MathUtils.degToRad(Math.max(8, Math.min(85, sunElevation)));
    const dist = 60;
    sun.position.set(
      dist * Math.cos(el) * Math.sin(az),
      dist * Math.sin(el),
      dist * Math.cos(el) * Math.cos(az)
    );
    sun.castShadow = sunEnabled;
    sun.intensity = sunEnabled ? 1.35 : 0.9;
    if (modelGroupRef.current) {
      modelGroupRef.current.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = sunEnabled;
          o.receiveShadow = sunEnabled;
        }
      });
    }
  }, [sunEnabled, sunAzimuth, sunElevation]);

  // Render translucent Level Datum Planes
  useEffect(() => {
    const lg = levelsGroupRef.current;
    if (!lg) return;
    disposeGroup(lg);
    if (!showLevels) return;
    const bb = model.bbox;
    const w = Math.max(8, bb.max.x - bb.min.x + 6);
    const d = Math.max(8, bb.max.z - bb.min.z + 6);
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    model.storeys.forEach((st, idx) => {
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: idx === 0 ? '#0f766e' : '#004A99',
        transparent: true,
        opacity: 0.06,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const plane = new THREE.Mesh(geo, mat);
      plane.position.set(cx, st.elevation + explodeFactor * idx * 2.5, cz);
      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: '#004A99', transparent: true, opacity: 0.4 })
      );
      plane.add(border);
      lg.add(plane);
    });
  }, [showLevels, model.storeys, model.bbox, explodeFactor]);

  // Build 3D BIM element geometries
  useEffect(() => {
    const group = modelGroupRef.current;
    if (!group) return;
    disposeGroup(group);
    pickablesRef.current = [];
    hoveredMeshRef.current = null;

    const clashIds = new Set<string>();
    const criticalIds = new Set<string>();
    clashes.forEach((c) => {
      clashIds.add(c.elementAId);
      clashIds.add(c.elementBId);
      if (c.severity === 'Critical') {
        criticalIds.add(c.elementAId);
        criticalIds.add(c.elementBId);
      }
    });

    const storeyIndexMap = new Map<string, number>();
    model.storeys.forEach((st, idx) => storeyIndexMap.set(st.id, idx));

    const planes = clipPlanesRef.current;

    // LOD 100: Conceptual vertical storey massing blocks only
    if (targetLod === 100) {
      const bb = model.bbox;
      const spanX = Math.max(4, bb.max.x - bb.min.x);
      const spanZ = Math.max(4, bb.max.z - bb.min.z);
      const cx = (bb.min.x + bb.max.x) * 0.5;
      const cz = (bb.min.z + bb.max.z) * 0.5;
      if (bb.min.y < -0.2) {
        const subH = Math.min(10, Math.abs(bb.min.y));
        const subGeo = new THREE.BoxGeometry(spanX, subH, spanZ);
        const subMat = new THREE.MeshStandardMaterial({
          color: '#92400e',
          roughness: 0.85,
          transparent: true,
          opacity: xrayMode ? 0.25 : 0.72,
          clippingPlanes: planes,
        });
        const subMesh = new THREE.Mesh(subGeo, subMat);
        subMesh.position.set(cx, -subH * 0.5, cz);
        subMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(subGeo), new THREE.LineBasicMaterial({ color: '#451a03', clippingPlanes: planes })));
        group.add(subMesh);
      }
      model.storeys.forEach((st, idx) => {
        if (hiddenElementIds.has(st.id)) return;
        if (st.elementIds.length > 0 && st.elementIds.every((id) => hiddenElementIds.has(id))) return;
        const h = Math.max(2.4, st.height || 3.2);
        const geo = new THREE.BoxGeometry(spanX, h - 0.04, spanZ);
        const mat = new THREE.MeshStandardMaterial({
          color: colorMode === 'storey' ? getStoreyColor(idx) : '#60a5fa',
          roughness: 0.65,
          transparent: true,
          opacity: xrayMode ? 0.22 : 0.74,
          clippingPlanes: planes,
        });
        const block = new THREE.Mesh(geo, mat);
        block.position.set(cx, st.elevation + h * 0.5 + explodeFactor * idx * 2.5, cz);
        block.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: '#004A99', clippingPlanes: planes })));
        block.userData = {
          bimId: st.id,
          bimName: `${st.name} (Conceptual Mass)`,
          bimCategory: 'IfcBuildingStorey',
          bimBadge: `LOD 100 · ${(spanX * spanZ).toFixed(0)} m²`,
          selectedId: selectedElementId,
          baseEmissive: 0x000000,
        };
        group.add(block);
        pickablesRef.current.push(block);
      });
      return;
    }

    for (const el of model.elements) {
      if (hiddenElementIds.has(el.id)) continue;
      if (el.category === 'IfcSpace' && !showSpaces) continue;
      if ((el.phaseOrder ?? 3) > activePhaseMax) continue;
      // LOD gating: omit openings at LOD 200 and omit MEP below LOD 350
      if (targetLod <= 200 && (el.category === 'IfcDoor' || el.category === 'IfcWindow')) continue;
      if (targetLod < 350 && el.discipline === 'MEP') continue;

      const storeyIdx = storeyIndexMap.get(el.storeyId) ?? 0;
      const explodeY = explodeFactor * storeyIdx * 2.5;
      const isSelected = el.id === selectedElementId;

      let hex = el.colorHex || CATEGORY_COLORS[el.category] || '#94a3b8';
      let opacity = 1.0;
      let transparent = false;

      if (colorMode === 'category') {
        hex = el.category === 'IfcWall' && el.discipline === 'Structural' && el.colorHex
          ? el.colorHex
          : CATEGORY_COLORS[el.category] || el.colorHex;
      } else if (colorMode === 'material') {
        hex = getMaterialColor(el.materialType);
      } else if (colorMode === 'storey') {
        hex = getStoreyColor(storeyIdx);
      } else if (colorMode === 'designRatio') {
        hex = el.discipline === 'Structural' || el.discipline === 'Foundation'
          ? el.designStatus === 'Fail'
            ? '#ef4444'
            : el.designRatio !== undefined
              ? getDesignRatioColor(el.designRatio)
              : el.designStatus === 'Pass'
                ? '#22c55e'
                : '#cbd5e1'
          : '#e2e8f0';
      } else if (colorMode === 'clash') {
        if (criticalIds.has(el.id)) {
          hex = '#dc2626';
        } else if (clashIds.has(el.id)) {
          hex = '#f59e0b';
        } else {
          hex = '#cbd5e1';
          opacity = 0.25;
          transparent = true;
        }
      } else if (colorMode === 'asBuilt') {
        if (el.asBuilt?.inspectionStatus === 'Verified') {
          hex = '#16a34a';
        } else if (el.asBuilt?.inspectionStatus === 'Deviation') {
          hex = el.asBuilt.deviationMm > 20 ? '#dc2626' : '#ea580c';
        } else {
          hex = '#94a3b8';
          opacity = el.category === 'IfcSpace' ? 0.12 : 0.45;
          transparent = true;
        }
      }

      if (el.category === 'IfcCurtainWall') {
        transparent = true;
        opacity = Math.min(opacity, 0.42);
      } else if (el.category === 'IfcWindow') {
        transparent = true;
        opacity = Math.min(opacity, 0.55);
      } else if (el.category === 'IfcSpace') {
        transparent = true;
        opacity = Math.min(opacity, 0.16);
      }

      if (xrayMode && !isSelected) {
        transparent = true;
        opacity = Math.min(opacity, el.discipline === 'MEP' ? 0.85 : 0.18);
      }

      if (showRebar && el.materialType === 'Concrete' && (el.category === 'IfcColumn' || el.category === 'IfcBeam' || el.category === 'IfcSlab' || (el.category === 'IfcWall' && el.discipline === 'Structural'))) {
        transparent = true;
        opacity = Math.min(opacity, 0.25);
      }

      const baseEmissive = isSelected ? 0x004a99 : 0x000000;
      const mat = new THREE.MeshStandardMaterial({
        color: isSelected ? '#0284c7' : hex,
        roughness: el.materialType === 'Steel' ? 0.35 : el.materialType === 'Glass' ? 0.12 : 0.78,
        metalness: el.materialType === 'Steel' ? 0.55 : el.materialType === 'Glass' ? 0.15 : 0.05,
        transparent,
        opacity,
        emissive: baseEmissive,
        emissiveIntensity: isSelected ? 0.45 : 0.25,
        clippingPlanes: planes,
        side: el.category === 'IfcSpace' || el.category === 'IfcCurtainWall' ? THREE.DoubleSide : THREE.FrontSide,
        depthWrite: !transparent || el.category === 'IfcWindow',
      });

      const addEdgeOverlay = (geom: THREE.BufferGeometry, targetMesh: THREE.Mesh, colorHex = '#1e293b', edgeOpacity = 0.38) => {
        if (!showEdges && !isSelected) return;
        const eg = new THREE.EdgesGeometry(geom, 24);
        const lm = new THREE.LineBasicMaterial({
          color: isSelected ? '#004A99' : colorHex,
          transparent: true,
          opacity: isSelected ? 0.95 : edgeOpacity,
          clippingPlanes: planes,
        });
        const lines = new THREE.LineSegments(eg, lm);
        targetMesh.add(lines);
      };

      let mesh: THREE.Mesh | null = null;

      const connActive = showConnections || targetLod >= 400;

      if (el.geomType === 'extrudedMember' && el.start && el.end) {
        const { ex, ey, ez, len } = buildMemberBasis(el.start, el.end, el.rollAngleDeg || 0);
        let geom: THREE.BufferGeometry;
        if (targetLod <= 200) {
          // Schematic bounding prism at LOD 200
          const pw = Math.max(0.1, el.profile?.width ?? 0.3);
          const pd = Math.max(0.1, el.profile?.depth ?? 0.3);
          geom = new THREE.BoxGeometry(pd, pw, len);
          geom.translate(0, 0, len * 0.5);
        } else {
          const profileShape = buildProfileShape(el.profile);
          geom = new THREE.ExtrudeGeometry(profileShape, {
            depth: len,
            bevelEnabled: false,
            curveSegments: 14,
          });
        }
        mesh = new THREE.Mesh(geom, mat);
        // Basis matrix maps local (x -> ey, y -> ez, z -> ex)
        const basis = new THREE.Matrix4().makeBasis(ey, ez, ex);
        mesh.quaternion.setFromRotationMatrix(basis);
        mesh.position.set(el.start.x, el.start.y + explodeY, el.start.z);
        addEdgeOverlay(geom, mesh);

        // Steel column base plate + 4 anchor bolts detail (LOD 400 or Conn toggle)
        if (targetLod >= 300 && connActive && el.category === 'IfcColumn' && el.materialType === 'Steel' && Math.min(el.start.y, el.end.y) <= 0.05) {
          // Local column basis puts depth along ey (-X) and width along ez (+Z)
          const bpX = (el.profile?.depth ?? 0.3) + 0.18;
          const bpZ = (el.profile?.width ?? 0.25) + 0.16;
          const bpGeo = new THREE.BoxGeometry(bpX, 0.025, bpZ);
          const bpMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.7, roughness: 0.35, clippingPlanes: planes });
          const bp = new THREE.Mesh(bpGeo, bpMat);
          const bx = el.start.y <= el.end.y ? el.start.x : el.end.x;
          const bz = el.start.y <= el.end.y ? el.start.z : el.end.z;
          bp.position.set(bx, 0.0125 + explodeY, bz);
          if (Math.abs(el.rollAngleDeg || 0) > 1e-6) {
            bp.rotation.y = THREE.MathUtils.degToRad(el.rollAngleDeg || 0);
          }
          const boltGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.055, 8);
          const boltMat = new THREE.MeshStandardMaterial({ color: '#e11d48', metalness: 0.5, roughness: 0.4, clippingPlanes: planes });
          [
            [-bpX * 0.36, -bpZ * 0.36],
            [bpX * 0.36, -bpZ * 0.36],
            [-bpX * 0.36, bpZ * 0.36],
            [bpX * 0.36, bpZ * 0.36],
          ].forEach(([ox, oz]) => {
            const bolt = new THREE.Mesh(boltGeo, boltMat);
            bolt.position.set(ox, 0.03, oz);
            bp.add(bolt);
          });
          group.add(bp);
        }

        // Steel beam end-plate + brace gusset plates (LOD 400 or Conn toggle)
        if (targetLod >= 300 && connActive && (el.category === 'IfcBeam' || el.category === 'IfcMember') && el.materialType === 'Steel') {
          const epW = (el.profile?.width ?? 0.15) + 0.06;
          const epH = (el.profile?.depth ?? 0.3) + 0.08;
          const epGeo = new THREE.BoxGeometry(epH, epW, 0.022);
          const epMat = new THREE.MeshStandardMaterial({ color: el.category === 'IfcMember' ? '#92400e' : '#334155', metalness: 0.75, roughness: 0.3, clippingPlanes: planes });
          const bMat = new THREE.Matrix4().makeBasis(ey, ez, ex);
          [0.012, len - 0.012].forEach((offset) => {
            const ep = new THREE.Mesh(epGeo, epMat);
            ep.quaternion.setFromRotationMatrix(bMat);
            ep.position.set(
              el.start!.x + ex.x * offset,
              el.start!.y + ex.y * offset + explodeY,
              el.start!.z + ex.z * offset
            );
            group.add(ep);
          });
        }

        // 3D Rebar cage preview strictly confined inside RC Columns & Beams (supports Circular & thin members)
        if (showRebar && el.materialType === 'Concrete' && (el.category === 'IfcColumn' || el.category === 'IfcBeam') && len > 0.08) {
          const profW = Math.max(0.06, el.profile?.width ?? 0.3);
          const profH = Math.max(0.06, el.profile?.depth ?? 0.4);
          const isCirc = el.profile?.shape === 'Circular';
          const cov = Math.min(0.04, profW * 0.18, profH * 0.18);
          const barR = Math.min(0.01, cov * 0.35);
          const barLen = Math.max(0.02, len - 2 * cov);
          const barGeo = new THREE.CylinderGeometry(barR, barR, barLen, 6);
          barGeo.rotateX(Math.PI / 2);
          const barMat = new THREE.MeshBasicMaterial({ color: '#b91c1c', clippingPlanes: planes });
          const cage = new THREE.Group();
          const bMat = new THREE.Matrix4().makeBasis(ey, ez, ex);
          cage.quaternion.setFromRotationMatrix(bMat);
          cage.position.set(el.start.x, el.start.y + explodeY, el.start.z);
          const hoopMat = new THREE.LineBasicMaterial({ color: '#0f766e', clippingPlanes: planes });

          if (isCirc) {
            const rCage = Math.max(0.015, profH * 0.5 - cov);
            const nBars = 6;
            for (let bi = 0; bi < nBars; bi++) {
              const ang = (bi * Math.PI * 2) / nBars;
              const bar = new THREE.Mesh(barGeo, barMat);
              bar.position.set(Math.cos(ang) * rCage, Math.sin(ang) * rCage, len * 0.5);
              cage.add(bar);
            }
            if (len >= 0.12) {
              const spacing = el.category === 'IfcColumn' ? 0.22 : 0.2;
              const nHoops = Math.min(28, Math.max(2, Math.floor(len / spacing)));
              const ptsCirc: THREE.Vector3[] = [];
              for (let s = 0; s <= 18; s++) {
                const a = (s / 18) * Math.PI * 2;
                ptsCirc.push(new THREE.Vector3(Math.cos(a) * rCage, Math.sin(a) * rCage, 0));
              }
              const hoopGeo = new THREE.BufferGeometry().setFromPoints(ptsCirc);
              for (let hIdx = 0; hIdx <= nHoops; hIdx++) {
                const loop = new THREE.Line(hoopGeo, hoopMat);
                loop.position.z = cov + (hIdx / Math.max(1, nHoops)) * Math.max(0.02, len - 2 * cov);
                cage.add(loop);
              }
            }
          } else {
            const rW = Math.max(0.02, profW - 2 * cov);
            const rH = Math.max(0.02, profH - 2 * cov);
            [
              [-rH * 0.5, -rW * 0.5],
              [rH * 0.5, -rW * 0.5],
              [rH * 0.5, rW * 0.5],
              [-rH * 0.5, rW * 0.5],
            ].forEach(([cx, cy]) => {
              const bar = new THREE.Mesh(barGeo, barMat);
              bar.position.set(cx, cy, len * 0.5);
              cage.add(bar);
            });
            if (len >= 0.12) {
              const spacing = el.category === 'IfcColumn' ? 0.22 : 0.2;
              const nHoops = Math.min(28, Math.max(2, Math.floor(len / spacing)));
              const ptsHoop = [
                new THREE.Vector3(-rH * 0.5, -rW * 0.5, 0),
                new THREE.Vector3(rH * 0.5, -rW * 0.5, 0),
                new THREE.Vector3(rH * 0.5, rW * 0.5, 0),
                new THREE.Vector3(-rH * 0.5, rW * 0.5, 0),
                new THREE.Vector3(-rH * 0.5, -rW * 0.5, 0),
              ];
              const hoopGeo = new THREE.BufferGeometry().setFromPoints(ptsHoop);
              for (let hIdx = 0; hIdx <= nHoops; hIdx++) {
                const loop = new THREE.Line(hoopGeo, hoopMat);
                loop.position.z = cov + (hIdx / Math.max(1, nHoops)) * Math.max(0.02, len - 2 * cov);
                cage.add(loop);
              }
            }
          }
          group.add(cage);
        }
      } else if (el.geomType === 'slabPolygon' && el.polygonXZ && el.polygonXZ.length >= 3) {
        const thickness = Math.max(0.05, el.thickness ?? 0.15);
        const shape = new THREE.Shape();
        el.polygonXZ.forEach((p, idx) => {
          if (idx === 0) shape.moveTo(p.x, -p.z);
          else shape.lineTo(p.x, -p.z);
        });
        shape.closePath();
        const geom = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
        // Rotate shape XY into XZ plane: rotation X = -PI/2 maps (x, y, z) -> (x, z, -y)
        geom.rotateX(-Math.PI / 2);
        mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(0, el.bbox.min.y + explodeY, 0);
        addEdgeOverlay(geom, mesh);

        // LOD 400 slab rebar mesh preview clipped strictly inside polygonXZ (no bars floating outside L-shaped/skewed slabs)
        if (showRebar && el.materialType === 'Concrete') {
          const rMat = new THREE.LineBasicMaterial({ color: '#b91c1c', clippingPlanes: planes });
          const midY = el.bbox.min.y + thickness * 0.5 + explodeY;
          const poly = el.polygonXZ;
          const pointInPolyXZ = (px: number, pz: number) => {
            let inside = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const xi = poly[i].x, zi = poly[i].z;
              const xj = poly[j].x, zj = poly[j].z;
              const intersect = (zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
              if (intersect) inside = !inside;
            }
            return inside;
          };
          const clipLineX = (rx: number): Array<[number, number]> => {
            const zs: number[] = [];
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const ax = poly[i].x, az = poly[i].z, bx = poly[j].x, bz = poly[j].z;
              if ((ax <= rx && bx > rx) || (bx <= rx && ax > rx)) {
                const t = (rx - ax) / (bx - ax);
                zs.push(az + t * (bz - az));
              }
            }
            zs.sort((a, b) => a - b);
            const segs: Array<[number, number]> = [];
            for (let k = 0; k + 1 < zs.length; k += 2) {
              const a = zs[k] + 0.05;
              const b = zs[k + 1] - 0.05;
              if (b > a && pointInPolyXZ(rx, (a + b) * 0.5)) segs.push([a, b]);
            }
            return segs;
          };
          const clipLineZ = (rz: number): Array<[number, number]> => {
            const xs: number[] = [];
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const ax = poly[i].x, az = poly[i].z, bx = poly[j].x, bz = poly[j].z;
              if ((az <= rz && bz > rz) || (bz <= rz && az > rz)) {
                const t = (rz - az) / (bz - az);
                xs.push(ax + t * (bx - ax));
              }
            }
            xs.sort((a, b) => a - b);
            const segs: Array<[number, number]> = [];
            for (let k = 0; k + 1 < xs.length; k += 2) {
              const a = xs[k] + 0.05;
              const b = xs[k + 1] - 0.05;
              if (b > a && pointInPolyXZ((a + b) * 0.5, rz)) segs.push([a, b]);
            }
            return segs;
          };
          const x0 = el.bbox.min.x + 0.06;
          const x1 = el.bbox.max.x - 0.06;
          const z0 = el.bbox.min.z + 0.06;
          const z1 = el.bbox.max.z - 0.06;
          const linePts: THREE.Vector3[] = [];
          const step = 0.45;
          for (let rx = x0; rx <= x1; rx += step) {
            for (const [za, zb] of clipLineX(rx)) linePts.push(new THREE.Vector3(rx, midY, za), new THREE.Vector3(rx, midY, zb));
          }
          for (let rz = z0; rz <= z1; rz += step) {
            for (const [xa, xb] of clipLineZ(rz)) linePts.push(new THREE.Vector3(xa, midY, rz), new THREE.Vector3(xb, midY, rz));
          }
          if (linePts.length >= 2) {
            group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(linePts), rMat));
          }
        }
      } else if (el.geomType === 'wall' && el.wallStart && el.wallEnd) {
        const len = Math.hypot(el.wallEnd.x - el.wallStart.x, el.wallEnd.z - el.wallStart.z);
        const h = el.wallHeight ?? 3.2;
        const t = el.wallThickness ?? 0.23;
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.lineTo(len, 0);
        shape.lineTo(len, h);
        shape.lineTo(0, h);
        shape.closePath();
        if (targetLod >= 300 && el.openings && el.openings.length > 0) {
          for (const op of el.openings) {
            const u0 = Math.max(0.05, op.uCenter - op.width * 0.5);
            const u1 = Math.min(len - 0.05, op.uCenter + op.width * 0.5);
            const v0 = Math.max(0, op.vBottom);
            const v1 = Math.min(h - 0.05, op.vBottom + op.height);
            if (u1 > u0 + 0.05 && v1 > v0 + 0.05) {
              const hole = new THREE.Path();
              hole.moveTo(u0, v0);
              hole.lineTo(u1, v0);
              hole.lineTo(u1, v1);
              hole.lineTo(u0, v1);
              hole.closePath();
              shape.holes.push(hole);
            }
          }
        }
        const geom = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
        geom.translate(0, 0, -t * 0.5);
        mesh = new THREE.Mesh(geom, mat);
        const angle = -Math.atan2(el.wallEnd.z - el.wallStart.z, el.wallEnd.x - el.wallStart.x);
        mesh.rotation.y = angle;
        mesh.position.set(el.wallStart.x, el.wallStart.y + explodeY, el.wallStart.z);
        addEdgeOverlay(geom, mesh);

        // Curtain wall mullions (LOD 300+)
        if (targetLod >= 300 && el.category === 'IfcCurtainWall') {
          const mulMat = new THREE.MeshStandardMaterial({
            color: '#1e293b',
            metalness: 0.65,
            roughness: 0.35,
            clippingPlanes: planes,
          });
          const numBays = Math.max(2, Math.round(len / 1.5));
          for (let i = 0; i <= numBays; i++) {
            const mulGeo = new THREE.BoxGeometry(0.05, h, t + 0.03);
            const mul = new THREE.Mesh(mulGeo, mulMat);
            mul.position.set((i / numBays) * len, h * 0.5, 0);
            mesh.add(mul);
          }
          const numRows = Math.max(1, Math.round(h / 1.5));
          for (let r = 0; r <= numRows; r++) {
            const trGeo = new THREE.BoxGeometry(len, 0.05, t + 0.03);
            const tr = new THREE.Mesh(trGeo, mulMat);
            tr.position.set(len * 0.5, (r / numRows) * h, 0);
            mesh.add(tr);
          }
        }
      } else if (el.geomType === 'openingHosted' && el.wallStart && el.wallEnd) {
        const wLen = Math.hypot(el.wallEnd.x - el.wallStart.x, el.wallEnd.z - el.wallStart.z) || 1;
        const ux = (el.wallEnd.x - el.wallStart.x) / wLen;
        const uz = (el.wallEnd.z - el.wallStart.z) / wLen;
        const u = el.openingUCenter ?? wLen * 0.5;
        const v0 = el.openingVBottom ?? 0;
        const wOp = el.openingWidth ?? 1.0;
        const hOp = el.openingHeight ?? 2.0;
        const thick = el.category === 'IfcDoor' ? 0.07 : 0.04;
        const geom = new THREE.BoxGeometry(wOp, hOp, thick);
        mesh = new THREE.Mesh(geom, mat);
        mesh.rotation.y = -Math.atan2(el.wallEnd.z - el.wallStart.z, el.wallEnd.x - el.wallStart.x);
        mesh.position.set(el.wallStart.x + ux * u, el.wallStart.y + v0 + hOp * 0.5 + explodeY, el.wallStart.z + uz * u);
        addEdgeOverlay(geom, mesh, '#0f172a', 0.6);

        // LOD 400 perimeter frame bars around doors/windows
        if (targetLod >= 400) {
          const fMat = new THREE.MeshStandardMaterial({ color: el.category === 'IfcDoor' ? '#451a03' : '#1e293b', metalness: 0.45, roughness: 0.4, clippingPlanes: planes });
          const fw = 0.05;
          const fd = thick + 0.08;
          const topB = new THREE.Mesh(new THREE.BoxGeometry(wOp + fw, fw, fd), fMat);
          topB.position.set(0, hOp * 0.5, 0);
          const botB = new THREE.Mesh(new THREE.BoxGeometry(wOp + fw, fw, fd), fMat);
          botB.position.set(0, -hOp * 0.5, 0);
          const lB = new THREE.Mesh(new THREE.BoxGeometry(fw, hOp, fd), fMat);
          lB.position.set(-wOp * 0.5, 0, 0);
          const rB = new THREE.Mesh(new THREE.BoxGeometry(fw, hOp, fd), fMat);
          rB.position.set(wOp * 0.5, 0, 0);
          mesh.add(topB, botB, lB, rB);
        }
      } else if (el.geomType === 'roof') {
        const spanX = Math.max(0.5, el.bbox.max.x - el.bbox.min.x);
        const spanZ = Math.max(0.5, el.bbox.max.z - el.bbox.min.z);
        const pitchH = Math.max(0.15, el.roofPitchHeight ?? 1.5);
        const thick = Math.max(0.08, el.thickness ?? 0.18);
        const baseY = el.bbox.min.y + explodeY;
        const style = el.roofStyle ?? 'flat';

        if (style === 'gable' || style === 'shed') {
          const shape = new THREE.Shape();
          if (style === 'gable') {
            shape.moveTo(0, 0);
            shape.lineTo(spanZ, 0);
            shape.lineTo(spanZ, thick * 0.6);
            shape.lineTo(spanZ * 0.5, pitchH + thick);
            shape.lineTo(0, thick * 0.6);
            shape.closePath();
          } else {
            shape.moveTo(0, 0);
            shape.lineTo(spanZ, 0);
            shape.lineTo(spanZ, thick);
            shape.lineTo(0, pitchH + thick);
            shape.closePath();
          }
          const geom = new THREE.ExtrudeGeometry(shape, { depth: spanX, bevelEnabled: false });
          // Extrude depth along +Z -> rotate Y = +PI/2 maps local (x->z, y->y, z->x)
          geom.rotateY(-Math.PI / 2);
          mesh = new THREE.Mesh(geom, mat);
          mesh.position.set(el.bbox.max.x, baseY, el.bbox.min.z);
          addEdgeOverlay(geom, mesh, '#0f172a', 0.55);

          // LOD 400 ridge cap & roof steel purlins
          if (targetLod >= 400 && style === 'gable') {
            const ridgeMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.6, roughness: 0.35, clippingPlanes: planes });
            const ridge = new THREE.Mesh(new THREE.BoxGeometry(spanX + 0.08, 0.08, 0.16), ridgeMat);
            ridge.position.set(-spanX * 0.5, pitchH + thick + 0.03, spanZ * 0.5);
            mesh.add(ridge);
            for (const frac of [0.22, 0.78]) {
              const pMesh = new THREE.Mesh(new THREE.BoxGeometry(spanX, 0.09, 0.08), ridgeMat);
              pMesh.position.set(-spanX * 0.5, pitchH * 0.5 + thick * 0.5, spanZ * frac);
              mesh.add(pMesh);
            }
          }
        } else {
          const geom = new THREE.BoxGeometry(spanX, thick, spanZ);
          mesh = new THREE.Mesh(geom, mat);
          mesh.position.set((el.bbox.min.x + el.bbox.max.x) * 0.5, baseY + thick * 0.5, (el.bbox.min.z + el.bbox.max.z) * 0.5);
          // Low parapet curb around flat roof
          const pH = Math.max(0.2, pitchH);
          const pT = 0.14;
          const pMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.8, clippingPlanes: planes });
          [
            [spanX, pH, pT, 0, pH * 0.5, -spanZ * 0.5 + pT * 0.5],
            [spanX, pH, pT, 0, pH * 0.5, spanZ * 0.5 - pT * 0.5],
            [pT, pH, spanZ, -spanX * 0.5 + pT * 0.5, pH * 0.5, 0],
            [pT, pH, spanZ, spanX * 0.5 - pT * 0.5, pH * 0.5, 0],
          ].forEach(([pw, ph, pd, px, py, pz]) => {
            const pm = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), pMat);
            pm.position.set(px, py, pz);
            mesh!.add(pm);
          });
          addEdgeOverlay(geom, mesh, '#0f172a', 0.45);
        }
      } else if (el.geomType === 'stair' && el.stairOrigin) {
        const shape = el.stairShape ?? 'straight';
        const fp = computeStairFootprint(shape, el.stairWidth ?? 1.2, el.stairRun ?? 3.6);
        const w = fp.width;
        const rise = Math.max(1.0, el.stairRise ?? 3.2);
        const run = fp.run;
        const steps = Math.max(8, Math.round(rise / 0.18));
        const baseY = el.storeyElevation + explodeY;
        const containerGeom = new THREE.BoxGeometry(0.01, 0.01, 0.01);
        mesh = new THREE.Mesh(containerGeom, new THREE.MeshBasicMaterial({ visible: false }));
        mesh.position.set(el.stairOrigin.x, baseY, el.stairOrigin.z);
        mesh.rotation.y = THREE.MathUtils.degToRad(el.stairAngleDeg ?? 0);

        if (targetLod <= 200) {
          // Schematic sloped stair ramp at LOD 200
          const rampLen = Math.hypot(run, rise);
          const rampGeo = new THREE.BoxGeometry(rampLen, 0.22, w);
          const ramp = new THREE.Mesh(rampGeo, mat);
          ramp.position.set(run * 0.5, rise * 0.5, w * 0.5);
          ramp.rotation.z = Math.atan2(rise, run);
          addEdgeOverlay(rampGeo, ramp, '#334155', 0.4);
          mesh.add(ramp);
        } else if (shape === 'u-shape') {
          const halfSteps = Math.ceil(steps / 2);
          const riserH = rise / steps;
          const midRise = halfSteps * riserH;
          const fRun = fp.flightRun;
          const landLen = fp.landingLen;
          const treadD = fRun / halfSteps;
          for (let i = 0; i < halfSteps; i++) {
            const g = new THREE.BoxGeometry(treadD * 1.02, riserH * (i + 1), w);
            const sm = new THREE.Mesh(g, mat);
            sm.position.set(i * treadD + treadD * 0.5, (riserH * (i + 1)) * 0.5, w * 0.5);
            addEdgeOverlay(g, sm, '#334155', 0.4);
            mesh.add(sm);
          }
          const landG = new THREE.BoxGeometry(landLen, 0.18, fp.landingDepthZ);
          const land = new THREE.Mesh(landG, mat);
          land.position.set(fRun + landLen * 0.5, midRise - 0.09, fp.landingDepthZ * 0.5);
          addEdgeOverlay(landG, land, '#334155', 0.45);
          mesh.add(land);
          const rem = steps - halfSteps;
          const treadD2 = fRun / Math.max(1, rem);
          for (let i = 0; i < rem; i++) {
            const g = new THREE.BoxGeometry(treadD2 * 1.02, riserH, w);
            const sm = new THREE.Mesh(g, mat);
            sm.position.set(fRun - i * treadD2 - treadD2 * 0.5, midRise + (i + 0.5) * riserH, w + fp.gapZ + w * 0.5);
            addEdgeOverlay(g, sm, '#334155', 0.4);
            mesh.add(sm);
          }
        } else if (shape === 'l-shape') {
          const halfSteps = Math.ceil(steps / 2);
          const riserH = rise / steps;
          const midRise = halfSteps * riserH;
          const fRun = fp.flightRun;
          const landSize = fp.landingLen;
          const treadD = fRun / halfSteps;
          for (let i = 0; i < halfSteps; i++) {
            const g = new THREE.BoxGeometry(treadD * 1.02, riserH * (i + 1), w);
            const sm = new THREE.Mesh(g, mat);
            sm.position.set(i * treadD + treadD * 0.5, (riserH * (i + 1)) * 0.5, w * 0.5);
            addEdgeOverlay(g, sm, '#334155', 0.4);
            mesh.add(sm);
          }
          const landG = new THREE.BoxGeometry(landSize, 0.18, landSize);
          const land = new THREE.Mesh(landG, mat);
          land.position.set(fRun + landSize * 0.5, midRise - 0.09, landSize * 0.5);
          addEdgeOverlay(landG, land, '#334155', 0.45);
          mesh.add(land);
          const rem = steps - halfSteps;
          const treadD2 = fRun / Math.max(1, rem);
          for (let i = 0; i < rem; i++) {
            const g = new THREE.BoxGeometry(landSize, riserH, treadD2 * 1.02);
            const sm = new THREE.Mesh(g, mat);
            sm.position.set(fRun + landSize * 0.5, midRise + (i + 0.5) * riserH, landSize + i * treadD2 + treadD2 * 0.5);
            addEdgeOverlay(g, sm, '#334155', 0.4);
            mesh.add(sm);
          }
        } else {
          const riserH = rise / steps;
          const treadD = run / steps;
          for (let i = 0; i < steps; i++) {
            const g = new THREE.BoxGeometry(treadD * 1.02, riserH * (i + 1), w);
            const sm = new THREE.Mesh(g, mat);
            sm.position.set(i * treadD + treadD * 0.5, (riserH * (i + 1)) * 0.5, w * 0.5);
            addEdgeOverlay(g, sm, '#334155', 0.4);
            mesh.add(sm);
          }
        }
      } else if (el.geomType === 'pile' && el.pileCenter) {
        const d = Math.max(0.25, el.pileDiameter ?? 0.5);
        const len = Math.max(2.0, el.pileLength ?? 8.0);
        const geom = new THREE.CylinderGeometry(d * 0.5, d * 0.5, len, 18);
        mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(el.pileCenter.x, el.storeyElevation - len * 0.5 + explodeY, el.pileCenter.z);
        addEdgeOverlay(geom, mesh, '#451a03', 0.45);
      } else if (el.geomType === 'mepSegment' && el.start && el.end) {
        const { ex, ey, ez, len } = buildMemberBasis(el.start, el.end, 0);
        const isPipe = el.category === 'IfcPipeSegment';
        let geom: THREE.BufferGeometry;
        if (isPipe) {
          const r = Math.max(0.025, (el.mepDiameter ?? 0.12) * 0.5);
          geom = new THREE.CylinderGeometry(r, r, len, 12);
          geom.rotateX(Math.PI / 2);
          geom.translate(0, 0, len * 0.5);
        } else {
          const w = Math.max(0.08, el.mepWidth ?? 0.45);
          const h = Math.max(0.04, el.mepHeight ?? 0.25);
          geom = new THREE.BoxGeometry(h, w, len);
          geom.translate(0, 0, len * 0.5);
        }
        mesh = new THREE.Mesh(geom, mat);
        mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ey, ez, ex));
        mesh.position.set(el.start.x, el.start.y + explodeY, el.start.z);
        addEdgeOverlay(geom, mesh, '#0f172a', 0.4);

        // LOD 400 MEP flanges/joint collars & threaded hanger rods
        if (targetLod >= 400) {
          const hwMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.75, roughness: 0.3, clippingPlanes: planes });
          const isVertRun = Math.abs(el.end.y - el.start.y) > Math.max(Math.abs(el.end.x - el.start.x), Math.abs(el.end.z - el.start.z));
          const flangeCount = Math.min(8, Math.max(2, Math.floor(len / 3.0) + 1));
          const flGeo = isPipe
            ? new THREE.CylinderGeometry(Math.max(0.05, (el.mepDiameter ?? 0.12) * 0.78), Math.max(0.05, (el.mepDiameter ?? 0.12) * 0.78), 0.04, 12).rotateX(Math.PI / 2)
            : new THREE.BoxGeometry(Math.max(0.08, (el.mepHeight ?? 0.25) + 0.05), Math.max(0.12, (el.mepWidth ?? 0.45) + 0.05), 0.04);
          for (let f = 0; f <= flangeCount; f++) {
            const fl = new THREE.Mesh(flGeo, hwMat);
            fl.position.z = (f / Math.max(1, flangeCount)) * len;
            mesh.add(fl);
          }
          if (!isVertRun) {
            const halfH = isPipe ? (el.mepDiameter ?? 0.12) * 0.5 : (el.mepHeight ?? 0.25) * 0.5;
            const nextStorey = model.storeys.find((s) => s.elevation > el.start!.y + 0.15);
            const soffitY = nextStorey ? nextStorey.elevation - 0.18 + explodeY : null;
            const baseRodBaseY = el.start.y + halfH + explodeY;
            const maxClear = soffitY !== null ? soffitY - baseRodBaseY : 0;
            if (maxClear >= 0.08) {
              const rodLen = Math.min(0.45, maxClear);
              const hangerCount = Math.min(6, Math.max(2, Math.floor(len / 2.6)));
              const rodGeo = new THREE.CylinderGeometry(0.01, 0.01, rodLen, 6);
              for (let hi = 1; hi <= hangerCount; hi++) {
                const frac = hi / (hangerCount + 1);
                const hx = el.start.x + (el.end.x - el.start.x) * frac;
                const hy = el.start.y + (el.end.y - el.start.y) * frac + halfH + explodeY;
                const hz = el.start.z + (el.end.z - el.start.z) * frac;
                const rod = new THREE.Mesh(rodGeo, hwMat);
                rod.position.set(hx, hy + rodLen * 0.5, hz);
                group.add(rod);
              }
            }
          }
        }
      } else {
        const sz = el.boxSize ?? {
          x: Math.max(0.1, el.bbox.max.x - el.bbox.min.x),
          y: Math.max(0.1, el.bbox.max.y - el.bbox.min.y),
          z: Math.max(0.1, el.bbox.max.z - el.bbox.min.z),
        };
        const c = el.boxCenter ?? el.centroid;
        const geom = new THREE.BoxGeometry(sz.x, sz.y, sz.z);
        mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(c.x, c.y + explodeY, c.z);
        addEdgeOverlay(geom, mesh, el.category === 'IfcSpace' ? '#7c3aed' : '#1e293b', el.category === 'IfcSpace' ? 0.55 : 0.4);
      }

      if (mesh) {
        mesh.castShadow = sunEnabled && el.category !== 'IfcSpace';
        mesh.receiveShadow = sunEnabled && el.category !== 'IfcSpace';
        const badge =
          targetLod >= 500 && el.asBuilt
            ? `LOD 500 · ${el.asBuilt.assetTag} (${el.asBuilt.inspectionStatus})`
            : targetLod >= 400 && el.fabrication
              ? `LOD 400 · ${el.fabrication.mark}`
              : `LOD ${targetLod}`;
        mesh.userData = {
          bimId: el.id,
          bimName: el.name,
          bimCategory: el.category,
          bimBadge: badge,
          selectedId: selectedElementId,
          baseEmissive,
        };
        group.add(mesh);

        // LOD 500 verification beacon in As-Built color mode
        if (targetLod >= 500 && colorMode === 'asBuilt' && el.asBuilt && el.category !== 'IfcSpace') {
          const bGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
          const bMat = new THREE.MeshBasicMaterial({
            color: el.asBuilt.inspectionStatus === 'Verified' ? '#22c55e' : '#f97316',
            depthTest: false,
          });
          const beacon = new THREE.Mesh(bGeo, bMat);
          beacon.position.set(el.centroid.x, el.bbox.max.y + 0.08 + explodeY, el.centroid.z);
          group.add(beacon);
        }

        if (el.category !== 'IfcSpace' || showSpaces) {
          pickablesRef.current.push(mesh);
        }
      }
    }
  }, [model, hiddenElementIds, selectedElementId, colorMode, showEdges, showSpaces, clashes, explodeFactor, showRebar, showConnections, xrayMode, sunEnabled, activePhaseMax, targetLod]);

  // Render clash intersection markers
  useEffect(() => {
    const cg = clashGroupRef.current;
    if (!cg) return;
    disposeGroup(cg);
    if (!showClashMarkers || clashes.length === 0) return;

    for (const c of clashes) {
      const dx = Math.max(0.16, c.overlapBox.max.x - c.overlapBox.min.x);
      const dy = Math.max(0.16, c.overlapBox.max.y - c.overlapBox.min.y);
      const dz = Math.max(0.16, c.overlapBox.max.z - c.overlapBox.min.z);
      const geo = new THREE.BoxGeometry(dx, dy, dz);
      const mat = new THREE.MeshBasicMaterial({
        color: c.severity === 'Critical' ? '#ef4444' : c.severity === 'Major' ? '#f97316' : '#facc15',
        transparent: true,
        opacity: 0.45,
        depthTest: false,
      });
      const box = new THREE.Mesh(geo, mat);
      box.position.set(c.midpoint.x, c.midpoint.y, c.midpoint.z);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: '#7f1d1d', depthTest: false })
      );
      box.add(edges);
      cg.add(box);
    }
  }, [clashes, showClashMarkers]);

  // Render 3D measure line & markers
  useEffect(() => {
    const mg = measureGroupRef.current;
    if (!mg) return;
    disposeGroup(mg);
    if (measurePoints.length === 0) return;

    const ptMat = new THREE.MeshBasicMaterial({ color: '#004A99', depthTest: false });
    const ptGeo = new THREE.SphereGeometry(0.14, 12, 12);
    measurePoints.forEach((p) => {
      const s = new THREE.Mesh(ptGeo, ptMat);
      s.position.set(p.x, p.y, p.z);
      mg.add(s);
    });
    if (measurePoints.length >= 2) {
      const pts = measurePoints.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineBasicMaterial({ color: '#dc2626', linewidth: 2, depthTest: false });
      mg.add(new THREE.Line(lineGeo, lineMat));
    }
  }, [measurePoints]);

  // Handle view preset & fit requests (only re-run on explicit presetRequest, NOT on every bbox edit)
  const modelBboxRef = useRef(model.bbox);
  modelBboxRef.current = model.bbox;
  useEffect(() => {
    if (!presetRequest) return;
    const cam = activeCamRef.current;
    const ctl = controlsRef.current;
    if (!cam || !ctl) return;

    const bb = modelBboxRef.current;
    const center = new THREE.Vector3(
      (bb.min.x + bb.max.x) * 0.5,
      (bb.min.y + bb.max.y) * 0.5,
      (bb.min.z + bb.max.z) * 0.5
    );
    const size = new THREE.Vector3(
      Math.max(2, bb.max.x - bb.min.x),
      Math.max(2, bb.max.y - bb.min.y),
      Math.max(2, bb.max.z - bb.min.z)
    );
    const radius = Math.max(4, size.length() * 0.55);
    const d = radius * 1.9;

    const dir = new THREE.Vector3(1, 0.72, 1).normalize();
    switch (presetRequest.preset) {
      case 'Top': dir.set(0, 1, 0.001).normalize(); break;
      case 'Front': dir.set(0, 0.05, 1).normalize(); break;
      case 'Back': dir.set(0, 0.05, -1).normalize(); break;
      case 'Right': dir.set(1, 0.05, 0).normalize(); break;
      case 'Left': dir.set(-1, 0.05, 0).normalize(); break;
      case 'Iso':
      case 'Fit':
      default: dir.set(1, 0.72, 1).normalize(); break;
    }

    cam.position.copy(center).addScaledVector(dir, d);
    ctl.target.copy(center);
    if (cam instanceof THREE.OrthographicCamera) {
      const container = containerRef.current;
      const asp = container ? Math.max(100, container.clientWidth) / Math.max(100, container.clientHeight) : 1.5;
      const frustumH = radius * 2.2;
      cam.left = (-frustumH * asp) / 2;
      cam.right = (frustumH * asp) / 2;
      cam.top = frustumH / 2;
      cam.bottom = -frustumH / 2;
      cam.zoom = 1;
      cam.updateProjectionMatrix();
    }
    ctl.update();
  }, [presetRequest]);

  // Handle focus on element / clash / BCF viewpoint
  useEffect(() => {
    if (!focusRequest) return;
    const cam = activeCamRef.current;
    const ctl = controlsRef.current;
    if (!cam || !ctl) return;
    const target = new THREE.Vector3(focusRequest.target.x, focusRequest.target.y, focusRequest.target.z);
    if (focusRequest.position) {
      cam.position.set(focusRequest.position.x, focusRequest.position.y, focusRequest.position.z);
    } else {
      const dir = cam.position.clone().sub(ctl.target).normalize();
      if (dir.lengthSq() < 1e-4) dir.set(1, 0.7, 1).normalize();
      const dist = Math.max(4, (focusRequest.radius ?? 2.5) * 3.2);
      cam.position.copy(target).addScaledVector(dir, dist);
    }
    if (cam instanceof THREE.OrthographicCamera) {
      const container = containerRef.current;
      const asp = container ? Math.max(100, container.clientWidth) / Math.max(100, container.clientHeight) : 1.5;
      const frustumH = Math.max(4, (focusRequest.radius ?? 2.5) * 3.2);
      cam.left = (-frustumH * asp) / 2;
      cam.right = (frustumH * asp) / 2;
      cam.top = frustumH / 2;
      cam.bottom = -frustumH / 2;
      cam.zoom = 1;
      cam.updateProjectionMatrix();
    }
    ctl.target.copy(target);
    ctl.update();
  }, [focusRequest]);

  if (webglError) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-100 p-6 text-center">
        <div className="bg-white border border-rose-300 rounded p-4 max-w-md shadow-sm space-y-2">
          <div className="font-bold text-rose-700 text-xs">3D WebGL Viewport Unavailable</div>
          <p className="text-[11px] text-slate-600">{webglError}</p>
          <p className="text-[10px] text-slate-500">
            Spatial tree, Properties, Clash Detection, IDS Validation, BCF Issues, and IFC4/IFCX/SAM-JSON exports remain fully active.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex-1 w-full h-full overflow-hidden bg-[#eef2f6]">
      <div ref={containerRef} className="w-full h-full" />

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          className="absolute pointer-events-none z-20 bg-white/95 border border-[#004A99] rounded px-2 py-1 shadow text-[10px]"
          style={{ left: Math.min(hoverInfo.x + 12, (containerRef.current?.clientWidth || 600) - 210), top: Math.max(8, hoverInfo.y - 42) }}
        >
          <div className="font-bold text-[#004A99]">{hoverInfo.name}</div>
          <div className="text-[9px] text-slate-500 font-mono">{hoverInfo.category}</div>
          {hoverInfo.badge && <div className="text-[8.5px] text-emerald-700 font-mono font-bold">{hoverInfo.badge}</div>}
        </div>
      )}

      {/* Design Ratio / Color Legend */}
      <div className="absolute bottom-2.5 left-2.5 pointer-events-none bg-white/90 border border-[#D1D1D1] rounded px-2 py-1 text-[9px] text-slate-700 shadow-sm flex flex-wrap items-center gap-2">
        {colorMode === 'category' && (
          <>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#3b82f6]" />Col</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#10b981]" />Beam</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#06b6d4]" />Brace</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#94a3b8]" />Slab</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#b45309]" />Footing</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#e2e8f0] border border-slate-400" />Wall</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#38bdf8]" />Curtain Wall</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#64748b]" />Roof</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#eab308]" />Stair</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#78350f]" />Pile</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#0ea5e9]" />Duct/MEP</span>
          </>
        )}
        {colorMode === 'designRatio' && (
          <>
            <span className="font-bold text-slate-500 uppercase">U.C.:</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#06b6d4]" />≤0.5</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#22c55e]" />0.5–0.7</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#eab308]" />0.7–0.9</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#f97316]" />0.9–1.0</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#ef4444]" />&gt;1.0</span>
          </>
        )}
        {colorMode === 'material' && (
          <>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#cbd5e1]" />Concrete</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#3b82f6]" />Steel</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#f1c7a5]" />Masonry</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#7dd3fc]" />Glass</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#b45309]" />Timber</span>
          </>
        )}
        {colorMode === 'storey' && <span className="font-semibold text-[#004A99]">Colored by Building Storey ({model.storeys.length} levels)</span>}
        {colorMode === 'clash' && (
          <>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#dc2626]" />Critical Clash</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#f59e0b]" />Major/Minor</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#cbd5e1]" />Clear</span>
          </>
        )}
        {colorMode === 'asBuilt' && (
          <>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#16a34a]" />Verified</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#ea580c]" />Deviation (≤20mm)</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#dc2626]" />Out of Tol (&gt;20mm)</span>
            <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-xs inline-block bg-[#94a3b8]" />Pending/LOD&lt;500</span>
          </>
        )}
        <span className="ml-1 pl-2 border-l border-slate-300 font-mono font-bold text-[#004A99]">LOD {targetLod}</span>
      </div>

      {/* Bottom Right Navigation Hint */}
      <div className="absolute bottom-2.5 right-2.5 pointer-events-none bg-white/90 border border-[#D1D1D1] rounded px-2 py-1 text-[9px] text-slate-500 shadow-sm">
        Left-Drag: Orbit · Right-Drag: Pan · Wheel: Zoom · {activeTool === 'measure' ? 'Click 2 points to measure' : 'Click element to inspect'}
      </div>
    </div>
  );
}
