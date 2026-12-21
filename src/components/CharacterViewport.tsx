import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  CameraPreset,
  CameraSnapshot,
  ViewportOptions,
} from '../types/character';
import type { ThreeInspectionBundle } from '../lib/threeInspector';
import { RigOverlay } from '../lib/rigOverlay';

export interface CharacterViewportHandle {
  frame: (preset?: CameraPreset) => void;
  seek: (seconds: number) => void;
  getCameraSnapshot: () => CameraSnapshot | null;
}

interface CharacterViewportProps {
  bundle: ThreeInspectionBundle | null;
  position: [number, number, number];
  scale: [number, number, number];
  rotationYDeg: number;
  selectedClipIndex: number | null;
  playing: boolean;
  looping: boolean;
  speed: number;
  selectedNodeId: string | null;
  options: ViewportOptions;
  onTimeUpdate: (time: number, duration: number) => void;
  onPlaybackEnded: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onCameraChange: (snapshot: CameraSnapshot) => void;
}

interface RestTransform {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

function captureRestPose(root: THREE.Object3D): Map<THREE.Object3D, RestTransform> {
  const map = new Map<THREE.Object3D, RestTransform>();
  root.traverse((obj) => {
    map.set(obj, {
      position: obj.position.clone(),
      quaternion: obj.quaternion.clone(),
      scale: obj.scale.clone(),
    });
  });
  return map;
}

function restoreRestPose(restMap: Map<THREE.Object3D, RestTransform>): void {
  for (const [obj, t] of restMap.entries()) {
    obj.position.copy(t.position);
    obj.quaternion.copy(t.quaternion);
    obj.scale.copy(t.scale);
  }
}

export const CharacterViewport = forwardRef<CharacterViewportHandle, CharacterViewportProps>(
  function CharacterViewport(props, ref) {
    const {
      bundle,
      position,
      scale,
      rotationYDeg,
      selectedClipIndex,
      playing,
      looping,
      speed,
      selectedNodeId,
      options,
      onTimeUpdate,
      onPlaybackEnded,
      onSelectNode,
      onCameraChange,
    } = props;

    const containerRef = useRef<HTMLDivElement | null>(null);

    // Keep latest callbacks/playback flags accessible inside the animation loop without recreating WebGL context
    const stateRef = useRef({
      playing,
      looping,
      speed,
      showBounds: options.showBounds,
      onTimeUpdate,
      onPlaybackEnded,
      onSelectNode,
      onCameraChange,
    });
    stateRef.current = {
      playing,
      looping,
      speed,
      showBounds: options.showBounds,
      onTimeUpdate,
      onPlaybackEnded,
      onSelectNode,
      onCameraChange,
    };

    // Imperative Three.js scene references
    const engineRef = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      characterPivot: THREE.Group;
      gridGroup: THREE.Group;
      shadowFloor: THREE.Mesh;
      boundsBox: THREE.Box3;
      boundsHelper: THREE.Box3Helper;
      mixer: THREE.AnimationMixer | null;
      activeAction: THREE.AnimationAction | null;
      activeDuration: number;
      currentTime: number;
      rigOverlay: RigOverlay | null;
      restPose: Map<THREE.Object3D, RestTransform>;
      nodeIdByObject: Map<THREE.Object3D, string>;
      objectByNodeId: Map<string, THREE.Object3D>;
      originalWireframes: Map<THREE.Material, boolean>;
      maxSpan: number;
      scaleAvg: number;
    } | null>(null);

    const frameInternal = (preset: CameraPreset = 'three-quarter') => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.characterPivot.updateMatrixWorld(true);
      const box = new THREE.Box3();
      let hasMesh = false;
      eng.characterPivot.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !obj.name.startsWith('UCX_') && obj.geometry) {
          obj.geometry.computeBoundingBox();
          if (obj.geometry.boundingBox) {
            box.union(obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld));
            hasMesh = true;
          }
        }
      });

      if (!hasMesh || box.isEmpty()) {
        box.set(new THREE.Vector3(-0.6, 0, -0.6), new THREE.Vector3(0.6, 1.8, 0.6));
      }

      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);

      const maxDim = Math.max(size.x, size.y, size.z, 0.4);
      const fovRad = THREE.MathUtils.degToRad(eng.camera.fov);
      const fitDist = (maxDim * 0.55) / Math.tan(fovRad * 0.5);
      const dist = Math.max(fitDist * 1.38, 1.1);

      const dir = new THREE.Vector3();
      switch (preset) {
        case 'front':
          dir.set(0, 0.14, 1);
          break;
        case 'side':
          dir.set(1, 0.14, 0);
          break;
        case 'back':
          dir.set(0, 0.14, -1);
          break;
        case 'top':
          dir.set(0, 1, 0.16);
          break;
        case 'three-quarter':
        default:
          dir.set(0.46, 0.28, 0.85);
          break;
      }
      dir.normalize();

      eng.controls.target.copy(center);
      eng.camera.position.copy(center).addScaledVector(dir, dist);
      eng.camera.near = Math.max(0.01, dist * 0.005);
      eng.camera.far = Math.max(120, dist * 40);
      eng.camera.updateProjectionMatrix();
      eng.controls.update();

      stateRef.current.onCameraChange({
        position: [
          Number(eng.camera.position.x.toFixed(4)),
          Number(eng.camera.position.y.toFixed(4)),
          Number(eng.camera.position.z.toFixed(4)),
        ],
        target: [
          Number(eng.controls.target.x.toFixed(4)),
          Number(eng.controls.target.y.toFixed(4)),
          Number(eng.controls.target.z.toFixed(4)),
        ],
        fovDeg: eng.camera.fov,
      });
    };

    const seekInternal = (seconds: number) => {
      const eng = engineRef.current;
      if (!eng || !eng.mixer || !eng.activeAction) return;
      const duration = eng.activeDuration;
      const clamped = duration > 0 ? Math.max(0, Math.min(duration, seconds)) : 0;
      eng.currentTime = clamped;
      eng.activeAction.time = clamped;
      eng.mixer.setTime(clamped);
      eng.characterPivot.updateMatrixWorld(true);
      eng.rigOverlay?.update(eng.scaleAvg);
      stateRef.current.onTimeUpdate(clamped, duration);
    };

    useImperativeHandle(ref, () => ({
      frame: (preset?: CameraPreset) => frameInternal(preset),
      seek: (seconds: number) => seekInternal(seconds),
      getCameraSnapshot: () => {
        const eng = engineRef.current;
        if (!eng) return null;
        return {
          position: [
            Number(eng.camera.position.x.toFixed(4)),
            Number(eng.camera.position.y.toFixed(4)),
            Number(eng.camera.position.z.toFixed(4)),
          ],
          target: [
            Number(eng.controls.target.x.toFixed(4)),
            Number(eng.controls.target.y.toFixed(4)),
            Number(eng.controls.target.z.toFixed(4)),
          ],
          fovDeg: eng.camera.fov,
        };
      },
    }));

    // Initialize WebGL renderer, studio lighting, environment, and render loop once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(container.clientWidth || 640, container.clientHeight || 480);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();

      // Local procedural studio environment for metallic/PBR materials (no external HDRI fetches)
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new RoomEnvironment();
      const envTarget = pmrem.fromScene(envScene, 0.04);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.65;
      envScene.dispose();
      pmrem.dispose();

      const camera = new THREE.PerspectiveCamera(
        45,
        (container.clientWidth || 640) / Math.max(1, container.clientHeight || 480),
        0.02,
        200,
      );
      camera.position.set(2.2, 1.8, 3.6);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 0.25;
      controls.maxDistance = 80;
      controls.target.set(0, 0.9, 0);

      const handleControlsEnd = () => {
        stateRef.current.onCameraChange({
          position: [
            Number(camera.position.x.toFixed(4)),
            Number(camera.position.y.toFixed(4)),
            Number(camera.position.z.toFixed(4)),
          ],
          target: [
            Number(controls.target.x.toFixed(4)),
            Number(controls.target.y.toFixed(4)),
            Number(controls.target.z.toFixed(4)),
          ],
          fovDeg: camera.fov,
        });
      };
      controls.addEventListener('end', handleControlsEnd);

      // Studio 3-point lighting
      const hemi = new THREE.HemisphereLight(0xd9e6f2, 0x1b2028, 0.65);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.85);
      keyLight.position.set(4.5, 7.5, 4.2);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 28;
      const shadowExtent = 5.5;
      keyLight.shadow.camera.left = -shadowExtent;
      keyLight.shadow.camera.right = shadowExtent;
      keyLight.shadow.camera.top = shadowExtent;
      keyLight.shadow.camera.bottom = -shadowExtent;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0x9ec5e6, 0.65);
      fillLight.position.set(-4.5, 3.0, 2.5);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0x5eead4, 0.55);
      rimLight.position.set(-2.5, 4.2, -5.0);
      scene.add(rimLight);

      // Architectural ground grid + subtle axis accent + shadow catcher
      const gridGroup = new THREE.Group();
      gridGroup.name = '__kardyn_stage_grid';

      const minorGrid = new THREE.GridHelper(16, 64, 0x252d37, 0x1c222a);
      (minorGrid.material as THREE.Material).transparent = true;
      (minorGrid.material as THREE.Material).opacity = 0.65;
      gridGroup.add(minorGrid);

      const majorGrid = new THREE.GridHelper(16, 16, 0x2f3b49, 0x252e39);
      majorGrid.position.y = 0.001;
      (majorGrid.material as THREE.Material).transparent = true;
      (majorGrid.material as THREE.Material).opacity = 0.9;
      gridGroup.add(majorGrid);

      // Subtle origin crosshairs (+X soft coral-muted, +Z mint-teal)
      const axisGeoX = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.003, 0),
        new THREE.Vector3(1.25, 0.003, 0),
      ]);
      const axisLineX = new THREE.Line(
        axisGeoX,
        new THREE.LineBasicMaterial({ color: 0xb85c66, transparent: true, opacity: 0.7 }),
      );
      const axisGeoZ = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.003, 0),
        new THREE.Vector3(0, 0.003, 1.25),
      ]);
      const axisLineZ = new THREE.Line(
        axisGeoZ,
        new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.85 }),
      );
      gridGroup.add(axisLineX, axisLineZ);

      const shadowGeo = new THREE.PlaneGeometry(24, 24);
      const shadowMat = new THREE.ShadowMaterial({ opacity: 0.36 });
      const shadowFloor = new THREE.Mesh(shadowGeo, shadowMat);
      shadowFloor.rotation.x = -Math.PI / 2;
      shadowFloor.position.y = -0.001;
      shadowFloor.receiveShadow = true;
      gridGroup.add(shadowFloor);

      scene.add(gridGroup);

      // Character transform root
      const characterPivot = new THREE.Group();
      characterPivot.name = '__kardyn_character_pivot';
      scene.add(characterPivot);

      // World bounds helper
      const boundsBox = new THREE.Box3(
        new THREE.Vector3(-0.5, 0, -0.5),
        new THREE.Vector3(0.5, 1, 0.5),
      );
      const boundsHelper = new THREE.Box3Helper(boundsBox, 0x2dd4bf);
      boundsHelper.visible = false;
      scene.add(boundsHelper);

      engineRef.current = {
        renderer,
        scene,
        camera,
        controls,
        characterPivot,
        gridGroup,
        shadowFloor,
        boundsBox,
        boundsHelper,
        mixer: null,
        activeAction: null,
        activeDuration: 0,
        currentTime: 0,
        rigOverlay: null,
        restPose: new Map(),
        nodeIdByObject: new Map(),
        objectByNodeId: new Map(),
        originalWireframes: new Map(),
        maxSpan: 1.8,
        scaleAvg: 1,
      };

      // Raycast click-to-select node on canvas (ignoring orbit drags)
      const raycaster = new THREE.Raycaster();
      const pointerDownPos = new THREE.Vector2();
      const pointerNdc = new THREE.Vector2();

      const onPointerDown = (e: PointerEvent) => {
        pointerDownPos.set(e.clientX, e.clientY);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const dx = e.clientX - pointerDownPos.x;
        const dy = e.clientY - pointerDownPos.y;
        if (dx * dx + dy * dy > 16) return;

        const eng = engineRef.current;
        if (!eng) return;
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, eng.camera);
        const hits = raycaster.intersectObjects(eng.characterPivot.children, true);
        if (hits.length > 0) {
          let obj: THREE.Object3D | null = hits[0].object;
          while (obj) {
            const matchedId = eng.nodeIdByObject.get(obj);
            if (matchedId) {
              stateRef.current.onSelectNode(matchedId);
              return;
            }
            obj = obj.parent;
          }
        }
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      // Resize observer
      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(1, Math.floor(entry.contentRect.width));
        const h = Math.max(1, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      });
      resizeObserver.observe(container);

      // Render & animation loop
      let rafId = 0;
      let lastTs = performance.now();
      let lastUiEmit = 0;

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
        lastTs = now;

        const eng = engineRef.current;
        if (!eng) return;

        const st = stateRef.current;

        if (eng.mixer && eng.activeAction && st.playing && eng.activeDuration > 0) {
          const advance = dt * Math.max(0, st.speed);
          if (advance > 0) {
            let nextTime = eng.currentTime + advance;
            if (st.looping) {
              nextTime = nextTime % eng.activeDuration;
            } else if (nextTime >= eng.activeDuration) {
              nextTime = eng.activeDuration;
              eng.currentTime = nextTime;
              eng.activeAction.time = nextTime;
              eng.mixer.setTime(nextTime);
              st.onTimeUpdate(nextTime, eng.activeDuration);
              st.onPlaybackEnded();
            }
            if (st.looping || nextTime < eng.activeDuration) {
              eng.currentTime = nextTime;
              eng.activeAction.time = nextTime;
              eng.mixer.setTime(nextTime);
            }
          }
          if (now - lastUiEmit >= 33) {
            lastUiEmit = now;
            st.onTimeUpdate(eng.currentTime, eng.activeDuration);
          }
        }

        eng.characterPivot.updateMatrixWorld(true);
        if (eng.rigOverlay) {
          eng.rigOverlay.update(eng.scaleAvg);
        }

        if (st.showBounds) {
          eng.boundsBox.setFromObject(eng.characterPivot);
          eng.boundsHelper.visible = !eng.boundsBox.isEmpty();
        } else {
          eng.boundsHelper.visible = false;
        }

        controls.update();
        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        controls.removeEventListener('end', handleControlsEnd);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        controls.dispose();
        envTarget.dispose();
        axisGeoX.dispose();
        axisGeoZ.dispose();
        (axisLineX.material as THREE.Material).dispose();
        (axisLineZ.material as THREE.Material).dispose();
        shadowGeo.dispose();
        shadowMat.dispose();
        boundsHelper.dispose();
        if (engineRef.current?.rigOverlay) {
          engineRef.current.rigOverlay.dispose();
        }
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
    }, []);

    // Mount new character bundle whenever loaded asset changes
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      // Clear previous character and overlay
      if (eng.mixer) {
        eng.mixer.stopAllAction();
        eng.mixer = null;
        eng.activeAction = null;
        eng.activeDuration = 0;
        eng.currentTime = 0;
      }
      if (eng.rigOverlay) {
        eng.scene.remove(eng.rigOverlay.group);
        eng.scene.remove(eng.rigOverlay.selectionOverlayGroup);
        eng.rigOverlay.dispose();
        eng.rigOverlay = null;
      }
      eng.characterPivot.clear();
      eng.restPose.clear();
      eng.nodeIdByObject.clear();
      eng.objectByNodeId.clear();
      eng.originalWireframes.clear();

      if (!bundle) return;

      // Enable shadows and record original wireframe flags, hide UCX_ collision helpers
      bundle.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const isUcx = obj.name.startsWith('UCX_');
          if (isUcx) {
            obj.visible = false;
            return;
          }
          obj.castShadow = true;
          obj.receiveShadow = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!mat) continue;
            if ('wireframe' in mat && !eng.originalWireframes.has(mat)) {
              eng.originalWireframes.set(mat, Boolean((mat as THREE.MeshStandardMaterial).wireframe));
            }
          }
        }
      });

      eng.restPose = captureRestPose(bundle.scene);
      eng.characterPivot.add(bundle.scene);

      eng.objectByNodeId = bundle.objectByNodeId;
      for (const [id, obj] of bundle.objectByNodeId.entries()) {
        eng.nodeIdByObject.set(obj, id);
      }

      const [sx, sy, sz] = bundle.asset.bounds.size;
      eng.maxSpan = Math.max(sx, sy, sz, 0.4);

      const overlay = new RigOverlay(bundle.rigNodes, eng.maxSpan);
      overlay.setSkeletonVisible(options.showSkeleton);
      eng.scene.add(overlay.group);
      eng.scene.add(overlay.selectionOverlayGroup);
      eng.rigOverlay = overlay;

      eng.mixer = new THREE.AnimationMixer(bundle.scene);

      // Sync initial transform immediately before framing
      eng.characterPivot.position.set(position[0], position[1], position[2]);
      eng.characterPivot.rotation.set(0, THREE.MathUtils.degToRad(rotationYDeg), 0);
      eng.characterPivot.scale.set(scale[0], scale[1], scale[2]);
      eng.scaleAvg = (Math.abs(scale[0]) + Math.abs(scale[1]) + Math.abs(scale[2])) / 3;
      eng.characterPivot.updateMatrixWorld(true);
      overlay.update(eng.scaleAvg);

      frameInternal('three-quarter');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bundle]);

    // Sync character transform live
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      const sx = Number.isFinite(scale[0]) && scale[0] > 0 ? scale[0] : 1;
      const sy = Number.isFinite(scale[1]) && scale[1] > 0 ? scale[1] : 1;
      const sz = Number.isFinite(scale[2]) && scale[2] > 0 ? scale[2] : 1;
      const px = Number.isFinite(position[0]) ? position[0] : 0;
      const py = Number.isFinite(position[1]) ? position[1] : 0;
      const pz = Number.isFinite(position[2]) ? position[2] : 0;
      const ry = Number.isFinite(rotationYDeg) ? rotationYDeg : 0;

      eng.characterPivot.position.set(px, py, pz);
      eng.characterPivot.rotation.set(0, THREE.MathUtils.degToRad(ry), 0);
      eng.characterPivot.scale.set(sx, sy, sz);
      eng.scaleAvg = (sx + sy + sz) / 3;
      eng.characterPivot.updateMatrixWorld(true);
      eng.rigOverlay?.update(eng.scaleAvg);
    }, [position, scale, rotationYDeg]);

    // Sync active animation clip
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng || !bundle || !eng.mixer) return;

      eng.mixer.stopAllAction();
      eng.activeAction = null;
      eng.activeDuration = 0;
      eng.currentTime = 0;

      // Always reset to bind/rest pose before applying new clip or staying in rest pose
      restoreRestPose(eng.restPose);

      if (selectedClipIndex === null || selectedClipIndex < 0) {
        eng.characterPivot.updateMatrixWorld(true);
        eng.rigOverlay?.update(eng.scaleAvg);
        stateRef.current.onTimeUpdate(0, 0);
        return;
      }

      const clip = bundle.animationClips[selectedClipIndex];
      if (!clip) {
        stateRef.current.onTimeUpdate(0, 0);
        return;
      }

      const action = eng.mixer.clipAction(clip);
      action.reset();
      action.setLoop(looping ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = true;
      action.play();

      eng.activeAction = action;
      eng.activeDuration = Math.max(0, clip.duration);
      eng.currentTime = 0;
      eng.mixer.setTime(0);
      eng.characterPivot.updateMatrixWorld(true);
      eng.rigOverlay?.update(eng.scaleAvg);
      stateRef.current.onTimeUpdate(0, eng.activeDuration);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bundle, selectedClipIndex]);

    // Update loop mode on active action without restarting playback position
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng?.activeAction) return;
      eng.activeAction.setLoop(looping ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      eng.activeAction.clampWhenFinished = true;
    }, [looping]);

    // Sync viewport display options (skeleton, grid, wireframe)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.gridGroup.visible = options.showGrid;
      eng.rigOverlay?.setSkeletonVisible(options.showSkeleton);

      for (const [mat, origWire] of eng.originalWireframes.entries()) {
        if ('wireframe' in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = options.wireframe ? true : origWire;
        }
      }
    }, [options.showGrid, options.showSkeleton, options.wireframe, bundle]);

    // Sync selected node highlight gizmo
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng?.rigOverlay) return;
      const obj = selectedNodeId ? eng.objectByNodeId.get(selectedNodeId) ?? null : null;
      eng.rigOverlay.setSelectedObject(obj);
      eng.rigOverlay.update(eng.scaleAvg);
    }, [selectedNodeId, bundle]);

    return (
      <div
        ref={containerRef}
        className="viewport-canvas-host"
        aria-label="3D character preview viewport"
      />
    );
  },
);
