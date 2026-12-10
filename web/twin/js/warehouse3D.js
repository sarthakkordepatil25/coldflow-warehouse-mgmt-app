/**
 * ColdFlow 3D Warehouse Digital Twin Engine (High-Scale Cutaway Industrial Facility)
 *
 * Implements:
 * 1. Massive 3-Chamber Cutaway Architecture (Freezer -20°C, Chiller 4°C, Ambient 25°C):
 *    - 96 units wide x 44 units deep x 14.5 units tall.
 *    - Concrete epoxy floor with polished specular reflections.
 *    - Insulated partition walls between chambers with beveled top front cutaways.
 *    - Continuous glowing neon LED perimeter strips framing each chamber.
 *    - Top roof fascia catwalk with industrial safety railings.
 *    - Large illuminated high-contrast signboards (FREEZER, CHILLER, AMBIENT).
 * 2. Heavy-Duty Multi-Aisle Pallet Racking (60 FPS via THREE.InstancedMesh):
 *    - 4 long parallel rack rows per chamber (12 long rows total), 4 tiers tall.
 *    - Hundreds of Euro-pallets and stacked cartons instantiated with minimal draw calls.
 *    - Front rack bays reserved for live interactive database batches (FEFO amber glow, barcode labels).
 * 3. Dynamic 4-Fan Back-Wall Evaporators:
 *    - Wide industrial refrigeration units on each back wall with 4 spinning impeller fans.
 *    - Sub-zero cold vapor particle systems for Freezer and Chiller.
 * 4. Autonomous AGV / Forklifts:
 *    - Primary counterbalanced yellow forklift on foreground apron wired to live FEFO dispatch.
 *    - Secondary parked forklift in Freezer aisle matching reference visual.
 * 5. CG CO1-CO6 Curriculum Compliance:
 *    - CO1/CO3: Complex 3D procedural geometry, racks, AGVs, fans, and pallets.
 *    - CO2: Interactive transformations (Translation, Rotation, Scale).
 *    - CO4: Perspective (Overview/Zone/Dock) and Orthographic (Top/Front) camera views.
 *    - CO5: 2D Minimap with interactive Cohen-Sutherland line clipping and 4-bit region outcodes.
 *    - CO6: PBR materials, dynamic lighting, thermal heatmap shader gradient, and shadow maps.
 */

class Warehouse3D {
  constructor(containerElement, onSelectCallback) {
    this.container = containerElement;
    this.onSelect = onSelectCallback || (() => {});

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();

    this.zoneObjects = {};
    this.palletMeshes = new Map();     // batchId -> Group (Interactive live DB batches)
    this.sensorNodes = new Map();      // sensorId -> Mesh
    this.coolingFans = [];             // { fan: Group, zone: string, overdrive: boolean }
    this.vaporEmitters = [];           // { points: Points, zone: string, count: number }
    this.agvVehicle = null;

    this.clock = new THREE.Clock();
    this.isCoolingActive = { Freezer: false, Chiller: false, Ambient: false };
    this.zoneAlertLevels = { Freezer: "NORMAL", Chiller: "NORMAL", Ambient: "NORMAL" };
    this.heatmapMode = false;
    this.qualityPreference = localStorage.getItem("coldflow_3d_quality") || "auto";
    this.activeQuality = "high";
    this.frameCounter = 0;
    this.minimapStride = 1;
    this.particleDensityScale = 1.0;
    this.pointerDownPos = null;

    // Procedural texture cache
    this.textures = {};

    this.init();
  }

  resolveEffectiveQuality(pref) {
    if (pref && pref !== "auto") return pref;
    const isNarrow = window.innerWidth <= 840;
    const isCoarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const isMobileUa = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
    const lowCores = (navigator.hardwareConcurrency || 8) <= 4;
    if (isMobileUa && isNarrow) return "eco";
    if (isNarrow || isCoarse || isMobileUa || lowCores) return "balanced";
    return "high";
  }

  setQualityProfile(pref) {
    this.qualityPreference = pref || "auto";
    localStorage.setItem("coldflow_3d_quality", this.qualityPreference);
    const effective = this.resolveEffectiveQuality(this.qualityPreference);
    this.activeQuality = effective;

    if (this.renderer) {
      if (effective === "eco") {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.15));
        this.renderer.shadowMap.enabled = false;
        this.minimapStride = 4;
        this.particleDensityScale = 0.35;
      } else if (effective === "balanced") {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        this.renderer.shadowMap.enabled = true;
        this.minimapStride = 2;
        this.particleDensityScale = 0.65;
      } else {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.shadowMap.enabled = true;
        this.minimapStride = 1;
        this.particleDensityScale = 1.0;
      }
      this.onWindowResize();
    }

    if (this.vaporEmitters) {
      this.vaporEmitters.forEach((em) => {
        if (em.points && em.points.geometry) {
          em.points.geometry.setDrawRange(0, Math.max(15, Math.floor(em.count * this.particleDensityScale)));
        }
      });
    }
    return effective;
  }

  getQualityState() {
    return { preference: this.qualityPreference, effective: this.activeQuality };
  }

  init() {
    // 1. Scene setup
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1526);
    this.scene.fog = new THREE.FogExp2(0x0b1526, 0.0042);

    // 2. Camera setup - CO4 Projections & Multi-Views
    const initialW = Math.max(1, this.container.clientWidth || window.innerWidth || 800);
    const initialH = Math.max(1, this.container.clientHeight || 470);
    const aspect = initialW / initialH;

    // Perspective Camera: default elevated wide panoramic overview framing all 3 chambers side-by-side
    this.perspectiveCamera = new THREE.PerspectiveCamera(38, aspect, 0.1, 400);
    this.perspectiveCamera.position.set(0, 26, 52);

    // Orthographic Top View
    const orthoH = 26;
    const orthoW = orthoH * aspect;
    this.orthoTopCamera = new THREE.OrthographicCamera(-orthoW, orthoW, orthoH, -orthoH, 0.1, 250);
    this.orthoTopCamera.position.set(0, 75, 2);
    this.orthoTopCamera.lookAt(0, 0, 2);

    // Orthographic Front View
    this.orthoFrontCamera = new THREE.OrthographicCamera(-orthoW, orthoW, orthoH, -orthoH, 0.1, 250);
    this.orthoFrontCamera.position.set(0, 8, 70);
    this.orthoFrontCamera.lookAt(0, 6, 0);

    this.camera = this.perspectiveCamera;
    this.viewMode = "perspective";

    // 3. Renderer setup with adaptive quality
    const initialQuality = this.resolveEffectiveQuality(this.qualityPreference);
    this.activeQuality = initialQuality;
    this.renderer = new THREE.WebGLRenderer({
      antialias: initialQuality !== "eco",
      powerPreference: initialQuality === "eco" ? "default" : "high-performance"
    });
    this.renderer.setSize(initialW, initialH);
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.48;
    this.renderer.domElement.style.touchAction = "none";
    this.container.appendChild(this.renderer.domElement);

    // 4. Orbit Controls (desktop mouse + mobile pinch/pan/rotate)
    this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = true;
    if (THREE.TOUCH) {
      this.controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN
      };
    }
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03; // Don't clip below floor
    this.controls.minDistance = 6;
    this.controls.maxDistance = 140;
    this.controls.target.set(0, 4.0, -2.0);

    // 5. Generate Procedural Textures
    this.generateProceduralTextures();

    // 6. Lighting Pipeline
    this.setupLighting();

    // 7. Build Massive Industrial Warehouse Architecture
    this.buildWarehouseArchitecture();

    // 8. Build AGV Autonomous Vehicles
    this.buildAGV();

    // Apply adaptive quality after scene/particles are built
    this.setQualityProfile(this.qualityPreference);

    // 9. Event Listeners & ResizeObserver
    window.addEventListener("resize", () => this.onWindowResize());
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.onWindowResize());
      this.resizeObserver.observe(this.container);
    }
    this.renderer.domElement.addEventListener("pointerdown", (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });
    this.renderer.domElement.addEventListener("click", (e) => this.onPointerClick(e));

    // 10. Initialize 2D Minimap with Cohen-Sutherland Line Clipping (CO5)
    this.initMinimap();

    // 11. Start Animation Loop
    this.animate();
  }

  // =========================================================================
  // CG CO4: PROJECTIONS & MULTI-VIEW CAMERAS
  // =========================================================================
  setViewMode(mode) {
    this.viewMode = mode;
    const aspect = this.container.clientWidth / (this.container.clientHeight || 470);

    if (mode === "ortho-top") {
      const orthoH = 26;
      const orthoW = orthoH * aspect;
      this.orthoTopCamera.left = -orthoW;
      this.orthoTopCamera.right = orthoW;
      this.orthoTopCamera.top = orthoH;
      this.orthoTopCamera.bottom = -orthoH;
      this.orthoTopCamera.updateProjectionMatrix();

      this.camera = this.orthoTopCamera;
      this.camera.position.set(0, 75, 2);
      this.controls.object = this.camera;
      this.controls.target.set(0, 0, 2);
      this.controls.enableRotate = false;
    } else if (mode === "ortho-front") {
      const orthoH = 18;
      const orthoW = orthoH * aspect;
      this.orthoFrontCamera.left = -orthoW;
      this.orthoFrontCamera.right = orthoW;
      this.orthoFrontCamera.top = orthoH;
      this.orthoFrontCamera.bottom = -orthoH;
      this.orthoFrontCamera.updateProjectionMatrix();

      this.camera = this.orthoFrontCamera;
      this.camera.position.set(0, 8, 70);
      this.controls.object = this.camera;
      this.controls.target.set(0, 6, 0);
      this.controls.enableRotate = false;
    } else {
      // Perspective mode (default)
      this.perspectiveCamera.aspect = aspect;
      this.perspectiveCamera.updateProjectionMatrix();
      this.camera = this.perspectiveCamera;
      this.controls.object = this.camera;
      this.controls.enableRotate = true;
    }
    this.controls.update();
  }

  // =========================================================================
  // CG CO2: GEOMETRIC TRANSFORMATIONS (Translation, Rotation, Scale)
  // =========================================================================
  setTransformTarget(targetName) {
    this.currentTransformTarget = targetName;
  }

  applyTransform(tx, tz, ryDeg, scale) {
    let obj = null;
    if (this.currentTransformTarget === "agv" && this.agvVehicle) {
      obj = this.agvVehicle.group;
    } else if (this.currentTransformTarget === "rackFreezer" && this.zoneObjects.Freezer) {
      obj = this.zoneObjects.Freezer.group;
    } else if (this.currentTransformTarget === "selectedPallet" && this.selectedPalletMesh) {
      obj = this.selectedPalletMesh;
    }

    if (obj) {
      obj.position.x = tx;
      obj.position.z = tz;
      obj.rotation.y = (ryDeg * Math.PI) / 180;
      obj.scale.set(scale, scale, scale);
    }
  }

  // =========================================================================
  // CG CO6: LIGHTING & MATERIAL PIPELINE CONTROLS
  // =========================================================================
  setAmbientIntensity(val) {
    if (this.ambLight) this.ambLight.intensity = parseFloat(val);
  }

  setSpotIntensity(val) {
    if (this.mainSun) this.mainSun.intensity = parseFloat(val);
    if (this.zoneLights) {
      this.zoneLights.forEach((l) => (l.intensity = parseFloat(val) * 1.5));
    }
  }

  toggleShadows(enabled) {
    if (this.renderer) {
      this.renderer.shadowMap.enabled = enabled;
      this.scene.traverse((child) => {
        if (child.material) child.material.needsUpdate = true;
      });
    }
  }

  toggleWireframe(enabled) {
    this.scene.traverse((child) => {
      if (child.isMesh && child.material && !child.userData.isParticle) {
        child.material.wireframe = enabled;
      }
    });
  }

  // =========================================================================
  // CG CO5: 2D FLOOR-PLAN MINIMAP WITH COHEN-SUTHERLAND LINE CLIPPING
  // =========================================================================
  initMinimap() {
    this.minimapCanvas = document.getElementById("minimap-canvas");
    this.clippingEnabled = true;
    // World coordinates clipping window boundaries (X: [-24, 24], Z: [-8, 18])
    this.clipBounds = { xmin: -24.0, xmax: 24.0, zmin: -8.0, zmax: 18.0 };

    // Define warehouse architectural lines in world coordinates (X, Z)
    this.warehouseAisles = [
      // Main foreground staging track
      { x0: -42, z0: 16.5, x1: 42, z1: 16.5, label: "Apron Track" },
      { x0: -42, z0: 22.0, x1: 42, z1: 22.0, label: "Dock Hazard" },

      // Entrance branch tracks into chambers
      { x0: -30, z0: 16.5, x1: -30, z1: 0, label: "Freezer Center" },
      { x0: 0, z0: 16.5, x1: 0, z1: 0, label: "Chiller Center" },
      { x0: 30, z0: 16.5, x1: 30, z1: 0, label: "Ambient Center" },

      // Rack aisles in Freezer (4 rows: X = -39.6, -33.2, -26.8, -20.4)
      { x0: -39.6, z0: -12.5, x1: -39.6, z1: 10.5, label: "F-Aisle-1" },
      { x0: -33.2, z0: -12.5, x1: -33.2, z1: 10.5, label: "F-Aisle-2" },
      { x0: -26.8, z0: -12.5, x1: -26.8, z1: 10.5, label: "F-Aisle-3" },
      { x0: -20.4, z0: -12.5, x1: -20.4, z1: 10.5, label: "F-Aisle-4" },

      // Rack aisles in Chiller (4 rows: X = -9.6, -3.2, 3.2, 9.6)
      { x0: -9.6, z0: -12.5, x1: -9.6, z1: 10.5, label: "C-Aisle-1" },
      { x0: -3.2, z0: -12.5, x1: -3.2, z1: 10.5, label: "C-Aisle-2" },
      { x0: 3.2, z0: -12.5, x1: 3.2, z1: 10.5, label: "C-Aisle-3" },
      { x0: 9.6, z0: -12.5, x1: 9.6, z1: 10.5, label: "C-Aisle-4" },

      // Rack aisles in Ambient (4 rows: X = 20.4, 26.8, 33.2, 39.6)
      { x0: 20.4, z0: -12.5, x1: 20.4, z1: 10.5, label: "A-Aisle-1" },
      { x0: 26.8, z0: -12.5, x1: 26.8, z1: 10.5, label: "A-Aisle-2" },
      { x0: 33.2, z0: -12.5, x1: 33.2, z1: 10.5, label: "A-Aisle-3" },
      { x0: 39.6, z0: -12.5, x1: 39.6, z1: 10.5, label: "A-Aisle-4" },

      // Partition walls
      { x0: -15.0, z0: -16.0, x1: -15.0, z1: 12.0, label: "Partition F/C" },
      { x0: 15.0, z0: -16.0, x1: 15.0, z1: 12.0, label: "Partition C/A" },

      // Facility perimeter
      { x0: -46.0, z0: -16.0, x1: 46.0, z1: -16.0, label: "Back Wall" },
      { x0: -46.0, z0: -16.0, x1: -46.0, z1: 12.0, label: "West Wall" },
      { x0: 46.0, z0: -16.0, x1: 46.0, z1: 12.0, label: "East Wall" }
    ];
  }

  // Cohen-Sutherland 4-bit region code calculation
  computeOutCode(x, z, xmin, xmax, zmin, zmax) {
    let code = 0; // 0000 = INSIDE
    if (x < xmin)      code |= 1; // 0001 = LEFT
    else if (x > xmax) code |= 2; // 0010 = RIGHT
    if (z < zmin)      code |= 4; // 0100 = BOTTOM
    else if (z > zmax) code |= 8; // 1000 = TOP
    return code;
  }

  // Cohen-Sutherland Line Clipping Algorithm
  cohenSutherlandClip(x0, z0, x1, z1, xmin, xmax, zmin, zmax) {
    let code0 = this.computeOutCode(x0, z0, xmin, xmax, zmin, zmax);
    let code1 = this.computeOutCode(x1, z1, xmin, xmax, zmin, zmax);
    let accept = false;

    let cx0 = x0, cz0 = z0, cx1 = x1, cz1 = z1;

    while (true) {
      if ((code0 | code1) === 0) {
        accept = true;
        break;
      } else if ((code0 & code1) !== 0) {
        break;
      } else {
        let x = 0, z = 0;
        let outcodeOut = code0 !== 0 ? code0 : code1;

        if (outcodeOut & 8) { // TOP (zmax)
          x = cx0 + ((cx1 - cx0) * (zmax - cz0)) / (cz1 - cz0);
          z = zmax;
        } else if (outcodeOut & 4) { // BOTTOM (zmin)
          x = cx0 + ((cx1 - cx0) * (zmin - cz0)) / (cz1 - cz0);
          z = zmin;
        } else if (outcodeOut & 2) { // RIGHT (xmax)
          z = cz0 + ((cz1 - cz0) * (xmax - cx0)) / (cx1 - cx0);
          x = xmax;
        } else if (outcodeOut & 1) { // LEFT (xmin)
          z = cz0 + ((cz1 - cz0) * (xmin - cx0)) / (cx1 - cx0);
          x = xmin;
        }

        if (outcodeOut === code0) {
          cx0 = x;
          cz0 = z;
          code0 = this.computeOutCode(cx0, cz0, xmin, xmax, zmin, zmax);
        } else {
          cx1 = x;
          cz1 = z;
          code1 = this.computeOutCode(cx1, cz1, xmin, xmax, zmin, zmax);
        }
      }
    }

    return { accept, x0: cx0, z0: cz0, x1: cx1, z1: cz1 };
  }

  drawMinimap() {
    if (!this.minimapCanvas) return;
    const ctx = this.minimapCanvas.getContext("2d");
    const cw = this.minimapCanvas.width;
    const ch = this.minimapCanvas.height;

    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = "#080c16";
    ctx.fillRect(0, 0, cw, ch);

    // Map world coords [-48, 48] in X to [0, cw], and [-18, 26] in Z to [0, ch]
    const toCanvasX = (wx) => ((wx + 48) / 96) * cw;
    const toCanvasY = (wz) => ((wz + 18) / 44) * ch;

    const { xmin, xmax, zmin, zmax } = this.clipBounds;
    const winX = toCanvasX(xmin);
    const winY = toCanvasY(zmin);
    const winW = toCanvasX(xmax) - winX;
    const winH = toCanvasY(zmax) - winY;

    // Draw full warehouse boundary
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 1;
    ctx.strokeRect(toCanvasX(-46), toCanvasY(-16), toCanvasX(46) - toCanvasX(-46), toCanvasY(22) - toCanvasY(-16));

    // Draw Cohen-Sutherland Clipping Window rectangle (Amber)
    ctx.fillStyle = "rgba(245, 158, 11, 0.08)";
    ctx.fillRect(winX, winY, winW, winH);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 2]);
    ctx.strokeRect(winX, winY, winW, winH);
    ctx.setLineDash([]);

    // Draw Warehouse Aisle Lines & Test Cohen-Sutherland Clipping
    let totalClipped = 0;
    this.warehouseAisles.forEach((line) => {
      // 1. Draw raw unclipped segment in faint red
      ctx.strokeStyle = "rgba(244, 63, 94, 0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(toCanvasX(line.x0), toCanvasY(line.z0));
      ctx.lineTo(toCanvasX(line.x1), toCanvasY(line.z1));
      ctx.stroke();

      // 2. Perform Cohen-Sutherland clipping
      if (this.clippingEnabled) {
        const clipped = this.cohenSutherlandClip(line.x0, line.z0, line.x1, line.z1, xmin, xmax, zmin, zmax);
        if (clipped.accept) {
          totalClipped++;
          // Draw accepted segment in vibrant emerald
          ctx.strokeStyle = "#10b981";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(toCanvasX(clipped.x0), toCanvasY(clipped.z0));
          ctx.lineTo(toCanvasX(clipped.x1), toCanvasY(clipped.z1));
          ctx.stroke();
        }
      }
    });

    // Draw AGV Position marker on Minimap
    if (this.agvVehicle && this.agvVehicle.group) {
      const agvX = toCanvasX(this.agvVehicle.group.position.x);
      const agvZ = toCanvasY(this.agvVehicle.group.position.z);
      ctx.fillStyle = "#eab308";
      ctx.beginPath();
      ctx.arc(agvX, agvZ, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Update clipping HUD badge
    const badge = document.getElementById("minimap-outcode-badge");
    if (badge) {
      badge.textContent = `Lines Accepted: ${totalClipped}/${this.warehouseAisles.length}`;
    }
  }

  generateProceduralTextures() {
    // 1. Concrete floor epoxy grid texture
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#101726";
    ctx.fillRect(0, 0, 512, 512);

    // Subtle concrete grain noise
    ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
    for (let i = 0; i < 3000; i++) {
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
    }

    // Industrial floor slab joints
    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= 512; x += 64) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 512); ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
    }

    const floorTex = new THREE.CanvasTexture(canvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(24, 12);
    this.textures.floor = floorTex;

    // 2. Hazard safety striped texture
    const hazardCanvas = document.createElement("canvas");
    hazardCanvas.width = 128;
    hazardCanvas.height = 128;
    const hctx = hazardCanvas.getContext("2d");
    hctx.fillStyle = "#eab308";
    hctx.fillRect(0, 0, 128, 128);
    hctx.fillStyle = "#18181b";
    for (let i = -128; i < 256; i += 32) {
      hctx.beginPath();
      hctx.moveTo(i, 0);
      hctx.lineTo(i + 16, 0);
      hctx.lineTo(i - 16, 128);
      hctx.lineTo(i - 32, 128);
      hctx.fill();
    }
    const hazardTex = new THREE.CanvasTexture(hazardCanvas);
    hazardTex.wrapS = THREE.RepeatWrapping;
    hazardTex.wrapT = THREE.RepeatWrapping;
    hazardTex.repeat.set(24, 1);
    this.textures.hazard = hazardTex;
  }

  setupLighting() {
    // Ambient & Hemisphere fill lighting - CO6
    this.ambLight = new THREE.AmbientLight(0x475569, 1.8);
    this.scene.add(this.ambLight);

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.15);
    hemiLight.position.set(0, 30, 0);
    this.scene.add(hemiLight);

    // Main warehouse overhead directional sunlight casting soft realistic shadows
    this.mainSun = new THREE.DirectionalLight(0xfffaf0, 1.85);
    this.mainSun.position.set(14, 38, 32);
    this.mainSun.castShadow = true;
    this.mainSun.shadow.mapSize.width = 2048;
    this.mainSun.shadow.mapSize.height = 2048;
    this.mainSun.shadow.camera.near = 1.0;
    this.mainSun.shadow.camera.far = 120;
    const d = 52;
    this.mainSun.shadow.camera.left = -d;
    this.mainSun.shadow.camera.right = d;
    this.mainSun.shadow.camera.top = d;
    this.mainSun.shadow.camera.bottom = -d;
    this.mainSun.shadow.bias = -0.0004;
    this.scene.add(this.mainSun);

    // Three Large Atmospheric Colored Chamber Lights (Vibrant Blue, Green, Red/Orange)
    this.zoneLights = [];
    const freezerLight = new THREE.PointLight(0x0ea5e9, 5.8, 48, 1.2);
    freezerLight.position.set(-30, 11.5, 0);
    this.scene.add(freezerLight);
    this.zoneLights.push(freezerLight);

    const chillerLight = new THREE.PointLight(0x10b981, 5.4, 48, 1.2);
    chillerLight.position.set(0, 11.5, 0);
    this.scene.add(chillerLight);
    this.zoneLights.push(chillerLight);

    const ambientLight = new THREE.PointLight(0xf97316, 5.2, 48, 1.2);
    ambientLight.position.set(30, 11.5, 0);
    this.scene.add(ambientLight);
    this.zoneLights.push(ambientLight);

    // Back-wall colored wash lights so evaporators & deep racks glow vividly
    [
      [-30, 0x0ea5e9],
      [0, 0x10b981],
      [30, 0xef4444]
    ].forEach(([zx, zCol]) => {
      const wash = new THREE.PointLight(zCol, 3.6, 36, 1.2);
      wash.position.set(zx, 9.5, -10.5);
      this.scene.add(wash);
    });

    // High-bay pendant aisle lights
    const pendantPositions = [
      [-36, 12, 4], [-24, 12, 4], [-36, 12, -4], [-24, 12, -4],
      [-6, 12, 4], [6, 12, 4], [-6, 12, -4], [6, 12, -4],
      [24, 12, 4], [36, 12, 4], [24, 12, -4], [36, 12, -4]
    ];
    pendantPositions.forEach(([px, py, pz]) => {
      const pLight = new THREE.PointLight(0xfff7ed, 1.15, 22, 1.3);
      pLight.position.set(px, py, pz);
      this.scene.add(pLight);
    });
  }

  buildWarehouseArchitecture() {
    // 1. Polished Concrete Epoxy Industrial Floor (108 x 48)
    const floorGeo = new THREE.PlaneGeometry(108, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.textures.floor,
      roughness: 0.28,
      metalness: 0.22
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, 4.0);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // 2. Yellow AGV Guide Track along foreground staging apron (Z = 16.5)
    const trackGeo = new THREE.PlaneGeometry(84, 0.45);
    const trackMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const track = new THREE.Mesh(trackGeo, trackMat);
    track.rotation.x = -Math.PI / 2;
    track.position.set(0, 0.015, 16.5);
    this.scene.add(track);

    // Branch tracks leading into the center aisle of each chamber
    [-30, 0, 30].forEach((bx) => {
      const bTrack = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 16.5), trackMat);
      bTrack.rotation.x = -Math.PI / 2;
      bTrack.position.set(bx, 0.016, 8.25);
      this.scene.add(bTrack);
    });

    // Hazard crosshatch border along loading dock (Z = 22.0)
    const hazardGeo = new THREE.PlaneGeometry(84, 0.8);
    const hazardMat = new THREE.MeshBasicMaterial({ map: this.textures.hazard });
    const hazardLine = new THREE.Mesh(hazardGeo, hazardMat);
    hazardLine.rotation.x = -Math.PI / 2;
    hazardLine.position.set(0, 0.02, 22.0);
    this.scene.add(hazardLine);

    // 3. Back Warehouse Wall (94m wide x 14.5m tall)
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x263347,
      roughness: 0.65,
      metalness: 0.22
    });
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(94, 14.5, 0.8), wallMat);
    backWall.position.set(0, 7.25, -16.0);
    backWall.receiveShadow = true;
    this.scene.add(backWall);

    // Outer Side Walls with beveled front slope
    [-46.0, 46.0].forEach((sx) => {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.8, 14.5, 28.0), wallMat);
      sideWall.position.set(sx, 7.25, -2.0);
      sideWall.receiveShadow = true;
      this.scene.add(sideWall);

      // Angled decorative front buttress wing
      const wingGeo = new THREE.BoxGeometry(0.8, 7.0, 6.0);
      const wing = new THREE.Mesh(wingGeo, wallMat);
      wing.position.set(sx, 3.5, 14.5);
      wing.receiveShadow = true;
      this.scene.add(wing);
    });

    // 4. Thick Insulated Partition Walls between chambers (at X = -15.0 and X = +15.0)
    const partitionMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.30
    });
    [-15.0, 15.0].forEach((px) => {
      const partition = new THREE.Mesh(new THREE.BoxGeometry(0.8, 14.2, 28.0), partitionMat);
      partition.position.set(px, 7.1, -2.0);
      partition.castShadow = true;
      partition.receiveShadow = true;
      this.scene.add(partition);

      // Front chamfer cap pillar
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.0, 14.4, 0.5), partitionMat);
      cap.position.set(px, 7.2, 12.0);
      this.scene.add(cap);
    });

    // 5. Roof Fascia Beam & Industrial Catwalk Safety Railing across front facade
    const roofBeamMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.3 });
    const roofFascia = new THREE.Mesh(new THREE.BoxGeometry(94, 1.2, 0.8), roofBeamMat);
    roofFascia.position.set(0, 14.2, 12.0);
    this.scene.add(roofFascia);

    // Catwalk floor platform
    const catwalkGeo = new THREE.BoxGeometry(92, 0.15, 1.6);
    const catwalkMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.9, roughness: 0.3 });
    const catwalk = new THREE.Mesh(catwalkGeo, catwalkMat);
    catwalk.position.set(0, 14.4, 12.0);
    this.scene.add(catwalk);

    // Catwalk industrial safety handrails
    const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.95, roughness: 0.2 });
    const topRailGeo = new THREE.CylinderGeometry(0.04, 0.04, 92, 12);
    const topRail = new THREE.Mesh(topRailGeo, railMat);
    topRail.rotation.z = Math.PI / 2;
    topRail.position.set(0, 15.4, 12.75);
    this.scene.add(topRail);

    const midRail = new THREE.Mesh(topRailGeo, railMat);
    midRail.rotation.z = Math.PI / 2;
    midRail.position.set(0, 14.9, 12.75);
    this.scene.add(midRail);

    // Stanchions every 4 meters
    for (let rx = -44; rx <= 44; rx += 4) {
      const stanchion = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.0, 8), railMat);
      stanchion.position.set(rx, 14.9, 12.75);
      this.scene.add(stanchion);
    }

    // 5b. Master Facility Rooftop Header Signboard ("COLDFLOW SMART COLD-CHAIN WAREHOUSE")
    const masterCanvas = document.createElement("canvas");
    masterCanvas.width = 1024;
    masterCanvas.height = 128;
    const mctx = masterCanvas.getContext("2d");
    mctx.fillStyle = "#071121";
    mctx.fillRect(0, 0, 1024, 128);
    mctx.strokeStyle = "#38bdf8";
    mctx.lineWidth = 6;
    mctx.strokeRect(4, 4, 1016, 120);
    mctx.fillStyle = "#f8fafc";
    mctx.font = "bold 44px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    mctx.textAlign = "center";
    mctx.textBaseline = "middle";
    mctx.fillText("COLDFLOW  ·  SMART COLD-CHAIN WAREHOUSE", 512, 64);

    const masterTex = new THREE.CanvasTexture(masterCanvas);
    const masterSign = new THREE.Mesh(
      new THREE.BoxGeometry(28.0, 2.2, 0.35),
      new THREE.MeshBasicMaterial({ map: masterTex })
    );
    masterSign.position.set(0, 18.0, 12.4);
    this.scene.add(masterSign);

    // Support pylons for master sign
    [-11.0, 11.0].forEach((px) => {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.6, 0.28), railMat);
      pylon.position.set(px, 15.8, 12.35);
      this.scene.add(pylon);
    });

    // 6. Overhead Insulated Refrigeration Pipework along back wall
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.9, roughness: 0.2 });
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 90, 16), pipeMat);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(0, 13.0, -14.8);
    this.scene.add(pipe);

    // 7. Build the Three Core Storage Zones
    this.buildStorageZone("Freezer", -30.0, 0x0088ff, -20.0, true);
    this.buildStorageZone("Chiller", 0.0, 0x00e676, 4.0, false);
    this.buildStorageZone("Ambient", 30.0, 0xff3d00, 25.0, false);

    // 8. Build IoT Sensor Nodes (SENSOR01-09)
    this.buildSensorNodes();

    // 9. Build Dispatch Dock Area (Z = 22.0)
    this.buildDispatchDock();
  }

  createCoolingFan(zoneName, colorHex) {
    const assembly = new THREE.Group();

    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.85,
      roughness: 0.28
    });
    const bladeMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.15,
      metalness: 0.72,
      roughness: 0.24,
      side: THREE.DoubleSide
    });

    // Circular shroud with rear drum
    const housing = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.12, 12, 32), housingMat);
    housing.position.z = 0.04;
    assembly.add(housing);

    const rearDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.80, 0.80, 0.2, 32), housingMat);
    rearDrum.rotation.x = Math.PI / 2;
    rearDrum.position.z = -0.06;
    assembly.add(rearDrum);

    // 6 curved aerodynamic fan blades
    const rotor = new THREE.Group();
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0.12, 0.05);
    bladeShape.bezierCurveTo(0.30, 0.12, 0.60, 0.22, 0.72, 0.52);
    bladeShape.bezierCurveTo(0.78, 0.72, 0.52, 0.86, 0.28, 0.72);
    bladeShape.bezierCurveTo(0.14, 0.64, 0.04, 0.36, 0.12, 0.05);

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.02,
      bevelThickness: 0.015,
      curveSegments: 12
    });
    for (let i = 0; i < 6; i++) {
      const blade = new THREE.Mesh(bladeGeo, bladeMat);
      blade.rotation.z = (i * Math.PI) / 3;
      blade.position.z = 0.08;
      blade.castShadow = true;
      rotor.add(blade);
    }

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.2, 24), bladeMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.16;
    hub.castShadow = true;
    rotor.add(hub);
    assembly.add(rotor);

    // Protective wire grille
    const grilleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.95, roughness: 0.20 });
    const grilleCenter = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.03, 20), grilleMat);
    grilleCenter.rotation.x = Math.PI / 2;
    grilleCenter.position.z = 0.22;
    assembly.add(grilleCenter);

    for (let i = 0; i < 8; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.55, 0.02), grilleMat);
      spoke.position.z = 0.21;
      spoke.rotation.z = (i * Math.PI) / 8;
      assembly.add(spoke);
    }

    assembly.userData.zoneName = zoneName;
    assembly.userData.impeller = rotor;
    return { assembly, impeller: rotor };
  }

  buildStorageZone(zoneName, xPos, colorHex, targetTemp, isFreezer) {
    const zoneGroup = new THREE.Group();
    zoneGroup.position.set(xPos, 0, 0);

    // 1. Zoned Floor Platform with subtle color reflection
    const platformGeo = new THREE.BoxGeometry(29.2, 0.05, 27.8);
    const platformMat = new THREE.MeshStandardMaterial({
      color: isFreezer ? 0x091b2e : (zoneName === "Chiller" ? 0x09261b : 0x24110d),
      roughness: 0.35,
      metalness: 0.25
    });
    const platform = new THREE.Mesh(platformGeo, platformMat);
    platform.position.set(0, 0.025, -2.0);
    platform.receiveShadow = true;
    zoneGroup.add(platform);

    // 2. GLOWING NEON LED PERIMETER STRIPS (Floor border + Portal Columns + Ceiling Lintel)
    const neonMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 4.2,
      roughness: 0.1
    });

    // Floor perimeter strips
    // Left floor edge
    const edgeL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 27.8), neonMat);
    edgeL.position.set(-14.5, 0.04, -2.0);
    zoneGroup.add(edgeL);
    // Right floor edge
    const edgeR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 27.8), neonMat);
    edgeR.position.set(14.5, 0.04, -2.0);
    zoneGroup.add(edgeR);
    // Front threshold edge
    const edgeF = new THREE.Mesh(new THREE.BoxGeometry(29.12, 0.06, 0.12), neonMat);
    edgeF.position.set(0, 0.045, 11.9);
    zoneGroup.add(edgeF);

    // Glowing Entrance Portal Contour Frame
    const postGeo = new THREE.BoxGeometry(0.16, 14.2, 0.16);
    const postL = new THREE.Mesh(postGeo, neonMat);
    postL.position.set(-14.5, 7.1, 12.0);
    zoneGroup.add(postL);

    const postR = new THREE.Mesh(postGeo, neonMat);
    postR.position.set(14.5, 7.1, 12.0);
    zoneGroup.add(postR);

    const lintel = new THREE.Mesh(new THREE.BoxGeometry(29.12, 0.16, 0.16), neonMat);
    lintel.position.set(0, 14.2, 12.0);
    zoneGroup.add(lintel);

    // 3. ILLUMINATED TOP FACADE SIGNBOARD (FREEZER / CHILLER / AMBIENT)
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 512;
    signCanvas.height = 128;
    const sctx = signCanvas.getContext("2d");
    const hexStr = `#${colorHex.toString(16).padStart(6, "0")}`;

    // Rich vibrant header background matching zone color
    const grad = sctx.createLinearGradient(0, 0, 0, 128);
    if (isFreezer) {
      grad.addColorStop(0, "#0369a1");
      grad.addColorStop(1, "#082f49");
    } else if (zoneName === "Chiller") {
      grad.addColorStop(0, "#059669");
      grad.addColorStop(1, "#064e3b");
    } else {
      grad.addColorStop(0, "#dc2626");
      grad.addColorStop(1, "#7f1d1d");
    }
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 512, 128);

    // Glowing border outline
    sctx.strokeStyle = hexStr;
    sctx.lineWidth = 10;
    sctx.strokeRect(5, 5, 502, 118);

    // Inner bright accent line
    sctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    sctx.lineWidth = 2;
    sctx.strokeRect(14, 14, 484, 100);

    // Bold clean white zone title + target temp badge
    sctx.fillStyle = "#ffffff";
    sctx.font = "bold 56px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    sctx.textAlign = "center";
    sctx.textBaseline = "middle";
    sctx.fillText(zoneName.toUpperCase(), 256, 52);

    sctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    sctx.font = "bold 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    sctx.fillText(`ZONE TARGET: ${targetTemp.toFixed(0)}°C`, 256, 98);

    const signTex = new THREE.CanvasTexture(signCanvas);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0xffffff,
      emissiveMap: signTex,
      emissiveIntensity: 0.95,
      roughness: 0.25
    });
    const signMesh = new THREE.Mesh(new THREE.BoxGeometry(10.5, 2.1, 0.35), signMat);
    // Positioned cleanly in front of the catwalk railings (z = 12.75) so rails never cross the text
    signMesh.position.set(0, 15.5, 12.95);
    zoneGroup.add(signMesh);

    // Dedicated sign wash light
    const signLight = new THREE.PointLight(colorHex, 1.8, 10);
    signLight.position.set(0, 15.0, 13.0);
    zoneGroup.add(signLight);

    // Status Indicator Bulb
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 1.5,
      roughness: 0.1
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), bulbMat);
    bulb.position.set(0, 14.2, 12.3);
    bulb.userData = { type: "indicatorBulb", zone: zoneName };
    zoneGroup.add(bulb);

    // 4. HEAVY 4-FAN BACK-WALL EVAPORATOR UNIT
    const evapGeo = new THREE.BoxGeometry(14.0, 2.2, 1.2);
    const evapMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.3 });
    const evap = new THREE.Mesh(evapGeo, evapMat);
    evap.position.set(0, 11.2, -15.2);
    zoneGroup.add(evap);

    // 4 circular fan shrouds with spinning impellers horizontally spaced
    [-5.1, -1.7, 1.7, 5.1].forEach((fanX) => {
      const fanModel = this.createCoolingFan(zoneName, colorHex);
      fanModel.assembly.position.set(fanX, 11.2, -14.5);
      zoneGroup.add(fanModel.assembly);
      this.coolingFans.push({ fan: fanModel.impeller, zone: zoneName });
    });

    // 5. INDUSTRIAL BACK-WALL SERVICE DOOR
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.4 });
    const backDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.4, 0.1), doorMat);
    backDoor.position.set(0, 1.7, -15.85);
    zoneGroup.add(backDoor);

    const kickplateMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.2 });
    const kickplate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.45, 0.04), kickplateMat);
    kickplate.position.set(0, 0.22, -15.78);
    zoneGroup.add(kickplate);

    // 6. MULTI-AISLE TEARDROP PALLET RACKING (4 Long Rows per Chamber, 4 Tiers Tall)
    const aisleX = [-9.6, -3.2, 3.2, 9.6];
    const tiers = [1.0, 3.4, 5.8, 8.2];
    const uprightMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, metalness: 0.75, roughness: 0.35 });
    const beamMat = new THREE.MeshStandardMaterial({ color: 0xea580c, metalness: 0.7, roughness: 0.3 });

    aisleX.forEach((rx) => {
      // 6 upright structural column pairs along the length (Z = -12.0 to 10.0)
      const columnZ = [-12.0, -7.5, -3.0, 1.5, 6.0, 10.0];
      columnZ.forEach((rz) => {
        [-0.55, 0.55].forEach((dx) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 10.0, 0.12), uprightMat);
          post.position.set(rx + dx, 5.0, rz);
          post.castShadow = true;
          zoneGroup.add(post);
        });

        // Cross bracing between upright posts
        const crossGeo = new THREE.BoxGeometry(1.15, 0.06, 0.04);
        const cross = new THREE.Mesh(crossGeo, uprightMat);
        cross.position.set(rx, 4.8, rz);
        zoneGroup.add(cross);
      });

      // 4 horizontal orange load beams along the full 23-meter row
      tiers.forEach((ty) => {
        const beamGeo = new THREE.BoxGeometry(1.25, 0.14, 22.5);
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.set(rx, ty, -1.0);
        beam.castShadow = true;
        beam.receiveShadow = true;
        zoneGroup.add(beam);
      });
    });

    // 7. DENSE PALLET & CARTON POPULATION (via InstancedMesh for 60 FPS)
    this.populateInstancedInventory(zoneGroup, zoneName, aisleX, tiers, isFreezer);

    // 8. Cold Vapor Particle Emitter for Freezer & Chiller
    if (isFreezer || zoneName === "Chiller") {
      const vaporCount = 100;
      const vaporGeo = new THREE.BufferGeometry();
      const positions = new Float32Array(vaporCount * 3);
      for (let i = 0; i < vaporCount * 3; i += 3) {
        positions[i] = (Math.random() - 0.5) * 26.0;
        positions[i + 1] = 10.0 - Math.random() * 8.0;
        positions[i + 2] = -12.0 + Math.random() * 22.0;
      }
      vaporGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const vaporMat = new THREE.PointsMaterial({
        color: isFreezer ? 0xbae6fd : 0xa7f3d0,
        size: 0.32,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending
      });
      const vaporPoints = new THREE.Points(vaporGeo, vaporMat);
      zoneGroup.add(vaporPoints);
      this.vaporEmitters.push({ points: vaporPoints, zone: zoneName, count: vaporCount });
    }

    // 9. Rolling Shutter Door for Thermal Breach simulation
    const doorGroup = new THREE.Group();
    const doorGeo = new THREE.BoxGeometry(28.8, 13.8, 0.12);
    const shutterMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.8,
      roughness: 0.35
    });
    const doorMesh = new THREE.Mesh(doorGeo, shutterMat);
    doorMesh.scale.y = 0.03; // Compactly rolled up inside the lintel when open
    doorMesh.position.set(0, 13.9, 12.0);
    doorMesh.visible = false;
    doorMesh.castShadow = true;
    doorMesh.receiveShadow = true;
    doorGroup.add(doorMesh);
    zoneGroup.add(doorGroup);

    this.scene.add(zoneGroup);
    this.zoneObjects[zoneName] = {
      group: zoneGroup,
      platform: platform,
      bulb: bulb,
      door: doorMesh,
      targetTemp: targetTemp,
      colorHex: colorHex
    };
  }

  /**
   * Populates deep/upper rack slots with realistic Euro-pallets and cartons
   * using THREE.InstancedMesh to achieve 60 FPS in minimal draw calls.
   */
  populateInstancedInventory(zoneGroup, zoneName, aisleX, tiers, isFreezer) {
    const palletGeo = new THREE.BoxGeometry(1.25, 0.12, 1.05);
    const palletMat = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.85 });

    let cartonColor1, cartonColor2;
    if (isFreezer) {
      cartonColor1 = 0x0284c7; // Icy blue
      cartonColor2 = 0xe0f2fe; // Frost white
    } else if (zoneName === "Chiller") {
      cartonColor1 = 0x059669; // Fresh produce green
      cartonColor2 = 0xfef08a; // Dairy crate yellow
    } else {
      cartonColor1 = 0xb45309; // Corrugated cardboard
      cartonColor2 = 0xea580c; // Industrial orange
    }

    const boxGeo = new THREE.BoxGeometry(0.50, 0.44, 0.44);
    const boxMat1 = new THREE.MeshStandardMaterial({ color: cartonColor1, roughness: 0.55, metalness: 0.1 });
    const boxMat2 = new THREE.MeshStandardMaterial({ color: cartonColor2, roughness: 0.55, metalness: 0.1 });

    // Calculate slot coordinates for deep bays (leaving front slots for live Supabase batches)
    const slotZ = [-10.5, -6.5, -2.5, 1.5]; // Deep bays
    const totalSlots = aisleX.length * tiers.length * slotZ.length;

    const palletMesh = new THREE.InstancedMesh(palletGeo, palletMat, totalSlots);
    const boxMesh1 = new THREE.InstancedMesh(boxGeo, boxMat1, totalSlots * 2);
    const boxMesh2 = new THREE.InstancedMesh(boxGeo, boxMat2, totalSlots * 2);

    palletMesh.castShadow = true;
    palletMesh.receiveShadow = true;
    boxMesh1.castShadow = true;
    boxMesh2.castShadow = true;

    const dummy = new THREE.Object3D();
    let pIdx = 0;
    let bIdx1 = 0;
    let bIdx2 = 0;

    aisleX.forEach((rx) => {
      tiers.forEach((ty) => {
        slotZ.forEach((sz) => {
          // Pallet transform
          dummy.position.set(rx, ty + 0.12, sz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          palletMesh.setMatrixAt(pIdx++, dummy.matrix);

          // Box 1 & 2 (front left / rear right)
          dummy.position.set(rx - 0.28, ty + 0.40, sz - 0.22);
          dummy.updateMatrix();
          boxMesh1.setMatrixAt(bIdx1++, dummy.matrix);

          dummy.position.set(rx + 0.28, ty + 0.40, sz + 0.22);
          dummy.updateMatrix();
          boxMesh1.setMatrixAt(bIdx1++, dummy.matrix);

          // Box 3 & 4 (front right / rear left)
          dummy.position.set(rx + 0.28, ty + 0.40, sz - 0.22);
          dummy.updateMatrix();
          boxMesh2.setMatrixAt(bIdx2++, dummy.matrix);

          dummy.position.set(rx - 0.28, ty + 0.40, sz + 0.22);
          dummy.updateMatrix();
          boxMesh2.setMatrixAt(bIdx2++, dummy.matrix);
        });
      });
    });

    palletMesh.instanceMatrix.needsUpdate = true;
    boxMesh1.instanceMatrix.needsUpdate = true;
    boxMesh2.instanceMatrix.needsUpdate = true;

    zoneGroup.add(palletMesh);
    zoneGroup.add(boxMesh1);
    zoneGroup.add(boxMesh2);
  }

  buildSensorNodes() {
    // 9 IoT Sensors distributed across the 3 massive chambers
    const sensorConfig = [
      { id: "SENSOR01", x: -38.0, y: 3.5, z: -2.0, zone: "Freezer" },
      { id: "SENSOR02", x: -30.0, y: 7.2, z: -12.0, zone: "Freezer" },
      { id: "SENSOR03", x: -22.0, y: 3.5, z: 4.0, zone: "Freezer" },
      { id: "SENSOR04", x: -8.0, y: 3.5, z: -2.0, zone: "Chiller" },
      { id: "SENSOR05", x: 0.0, y: 7.2, z: -12.0, zone: "Chiller" },
      { id: "SENSOR06", x: 8.0, y: 3.5, z: 4.0, zone: "Chiller" },
      { id: "SENSOR07", x: 22.0, y: 3.5, z: -2.0, zone: "Ambient" },
      { id: "SENSOR08", x: 30.0, y: 7.2, z: -12.0, zone: "Ambient" },
      { id: "SENSOR09", x: 38.0, y: 3.5, z: 4.0, zone: "Ambient" }
    ];

    const sensorGeo = new THREE.OctahedronGeometry(0.35);
    sensorConfig.forEach((cfg) => {
      const sensorMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.8,
        roughness: 0.1
      });
      const mesh = new THREE.Mesh(sensorGeo, sensorMat);
      mesh.position.set(cfg.x, cfg.y, cfg.z);
      mesh.userData = { type: "sensor", sensorId: cfg.id, zone: cfg.zone };
      this.scene.add(mesh);
      this.sensorNodes.set(cfg.id, mesh);
    });
  }

  buildDispatchDock() {
    // Staging Floor Ramps & Loading Dock Levelers (Matching Screenshot at Z = 22.0)
    const rampMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.4 });
    const bumperMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });
    const hazardMat = new THREE.MeshBasicMaterial({ map: this.textures.hazard });

    // Dock 1 (Left dock at x = -18.0) and Dock 2 (Right dock at x = 18.0)
    [-18.0, 18.0].forEach((dx) => {
      // Recessed ramp pit
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.16, 4.2), rampMat);
      ramp.position.set(dx, 0.08, 22.0);
      ramp.receiveShadow = true;
      this.scene.add(ramp);

      // Yellow/black hazard border
      const hz = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 0.45), hazardMat);
      hz.rotation.x = -Math.PI / 2;
      hz.position.set(dx, 0.17, 19.8);
      this.scene.add(hz);

      // Black rubber dock bumpers
      [-2.1, 2.1].forEach((bx) => {
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.35), bumperMat);
        bumper.position.set(dx + bx, 0.3, 24.2);
        bumper.castShadow = true;
        this.scene.add(bumper);
      });

      // Yellow safety bollards
      [-2.6, 2.6].forEach((bx) => {
        const bollardGeo = new THREE.CylinderGeometry(0.12, 0.12, 1.1, 16);
        const bollardMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3 });
        const bollard = new THREE.Mesh(bollardGeo, bollardMat);
        bollard.position.set(dx + bx, 0.55, 23.8);
        bollard.castShadow = true;
        this.scene.add(bollard);
      });
    });
  }

  buildAGV() {
    // Industrial Counterbalanced Yellow Forklift AGV (matching user reference)
    const agvGroup = new THREE.Group();

    // Heavy main chassis
    const bodyGeo = new THREE.BoxGeometry(1.6, 0.75, 2.4);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xeab308, metalness: 0.6, roughness: 0.3 });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.55;
    body.castShadow = true;
    agvGroup.add(body);

    // Dark counterweight block at rear
    const cwMat = new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.8, roughness: 0.4 });
    const counterweight = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.72, 0.6), cwMat);
    counterweight.position.set(0, 0.55, -0.92);
    agvGroup.add(counterweight);

    // Heavy black tires
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.9 });
    [[-0.85, 0.8], [0.85, 0.8], [-0.85, -0.7], [0.85, -0.7]].forEach(([wx, wz]) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.28, 16), wheelMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.32, wz);
      wheel.castShadow = true;
      agvGroup.add(wheel);
    });

    // Vertical black mast columns
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85 });
    const leftMast = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.4, 0.16), mastMat);
    leftMast.position.set(-0.45, 1.45, 1.25);
    agvGroup.add(leftMast);
    const rightMast = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.4, 0.16), mastMat);
    rightMast.position.set(0.45, 1.45, 1.25);
    agvGroup.add(rightMast);

    // Overhead protective driver roll-cage
    const cageMat = new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.9 });
    const cageTop = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 1.4), cageMat);
    cageTop.position.set(0, 2.3, 0.1);
    agvGroup.add(cageTop);
    [[-0.6, 0.7], [0.6, 0.7], [-0.6, -0.5], [0.6, -0.5]].forEach(([cx, cz]) => {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 0.08), cageMat);
      pillar.position.set(cx, 1.6, cz);
      agvGroup.add(pillar);
    });

    // Fork carriage & steel tines
    const forkCarriage = new THREE.Group();
    const forkCross = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.25, 0.08), mastMat);
    forkCross.position.set(0, 0.45, 1.34);
    forkCarriage.add(forkCross);

    const forkGeo = new THREE.BoxGeometry(0.12, 0.05, 1.4);
    const forkMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.95 });
    const forkL = new THREE.Mesh(forkGeo, forkMat);
    forkL.position.set(-0.32, 0.25, 1.95);
    forkCarriage.add(forkL);
    const forkR = new THREE.Mesh(forkGeo, forkMat);
    forkR.position.set(0.32, 0.25, 1.95);
    forkCarriage.add(forkR);
    agvGroup.add(forkCarriage);

    // Flashing amber safety strobe beacon
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.4
    });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 12), beaconMat);
    beacon.position.set(0, 2.4, -0.5);
    agvGroup.add(beacon);

    // Position primary AGV on foreground apron
    agvGroup.position.set(0, 0, 16.5);
    this.scene.add(agvGroup);

    // Secondary Forklift Robot parked inside Freezer aisle (matching user reference)
    const freezerBot = agvGroup.clone();
    freezerBot.position.set(-36.4, 0, 4.5);
    this.scene.add(freezerBot);

    // Glowing Waypoint Path Trail (Ribbon)
    const trailGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.05, 16.5),
      new THREE.Vector3(0, 0.05, 16.5)
    ]);
    const trailMat = new THREE.LineBasicMaterial({
      color: 0x06b6d4,
      linewidth: 3,
      transparent: true,
      opacity: 0.9
    });
    this.agvTrailMesh = new THREE.Line(trailGeo, trailMat);
    this.agvTrailMesh.visible = false;
    this.scene.add(this.agvTrailMesh);

    this.agvVehicle = {
      group: agvGroup,
      forks: forkCarriage,
      beacon: beacon,
      isMoving: false,
      status: "IDLE",
      speed: 0.0,
      targetSlot: "DOCK"
    };
  }

  getNextOpenSlotLabel(zoneName, batchList) {
    const zKey = (zoneName || "Chiller");
    const count = (batchList || []).filter((b) => (b.zoneName || "").toLowerCase() === zKey.toLowerCase()).length;
    const prefix = zKey === "Freezer" ? "FRZ" : (zKey === "Ambient" ? "AMB" : "CHL");
    const slots = [
      [-3.2, 1.0, 6.0], [3.2, 1.0, 6.0],
      [-3.2, 3.4, 6.0], [3.2, 3.4, 6.0],
      [-3.2, 1.0, 10.0], [3.2, 1.0, 10.0],
      [-9.6, 1.0, 6.0], [9.6, 1.0, 6.0]
    ];
    const idx = count % slots.length;
    const [sx, sy, sz] = slots[idx];
    const tier = sy > 2.0 ? "T2" : "T1";
    return `${prefix}-${tier}-BAY0${idx + 1} (Z:${sz.toFixed(0)}, X:${sx > 0 ? "+" : ""}${sx.toFixed(1)})`;
  }

  /**
   * Synchronizes 3D Pallet Containers with live database batches.
   * Places batches in prime accessible front bays so users can click/raycast them.
   */
  syncBatches(batchList, nextFefoBatchId) {
    const activeIds = new Set(batchList.map((b) => b.batchId));

    // Remove pallets that were dispatched or deleted
    for (const [batchId, mesh] of this.palletMeshes.entries()) {
      if (!activeIds.has(batchId)) {
        this.scene.remove(mesh);
        this.palletMeshes.delete(batchId);
      }
    }

    // Precise front-aisle rack slot allocation (baseX per chamber, accessible slots at Z = 6.0 and Z = 10.0)
    const slotMap = {
      Freezer: {
        baseX: -30.0,
        slots: [
          [-3.2, 1.0, 6.0], [3.2, 1.0, 6.0],
          [-3.2, 3.4, 6.0], [3.2, 3.4, 6.0],
          [-3.2, 1.0, 10.0], [3.2, 1.0, 10.0],
          [-9.6, 1.0, 6.0], [9.6, 1.0, 6.0]
        ],
        count: 0
      },
      Chiller: {
        baseX: 0.0,
        slots: [
          [-3.2, 1.0, 6.0], [3.2, 1.0, 6.0],
          [-3.2, 3.4, 6.0], [3.2, 3.4, 6.0],
          [-3.2, 1.0, 10.0], [3.2, 1.0, 10.0],
          [-9.6, 1.0, 6.0], [9.6, 1.0, 6.0]
        ],
        count: 0
      },
      Ambient: {
        baseX: 30.0,
        slots: [
          [-3.2, 1.0, 6.0], [3.2, 1.0, 6.0],
          [-3.2, 3.4, 6.0], [3.2, 3.4, 6.0],
          [-3.2, 1.0, 10.0], [3.2, 1.0, 10.0],
          [-9.6, 1.0, 6.0], [9.6, 1.0, 6.0]
        ],
        count: 0
      }
    };

    batchList.forEach((batch) => {
      const zName = batch.zoneName || "Chiller";
      const zoneData = slotMap[zName] || slotMap["Chiller"];
      const slotIndex = zoneData.count % zoneData.slots.length;
      zoneData.count++;
      const [sx, sy, sz] = zoneData.slots[slotIndex];
      const posX = zoneData.baseX + sx;
      const posY = sy;
      const posZ = sz;

      let mesh = this.palletMeshes.get(batch.batchId);
      const isNextFefo = (batch.batchId === nextFefoBatchId);

      if (!mesh) {
        mesh = this.createPalletMesh(batch, isNextFefo);
        mesh.position.set(posX, posY, posZ);
        this.scene.add(mesh);
        this.palletMeshes.set(batch.batchId, mesh);
      } else {
        mesh.position.set(posX, posY, posZ);
        mesh.userData.batch = batch;
        this.updatePalletHighlight(mesh, isNextFefo);
      }
    });

    // Highlight available vs occupied front-aisle rack slots
    if (!this.slotIndicatorGroup) {
      this.slotIndicatorGroup = new THREE.Group();
      this.scene.add(this.slotIndicatorGroup);
    }
    while (this.slotIndicatorGroup.children.length > 0) {
      const child = this.slotIndicatorGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    const markerGeo = new THREE.BoxGeometry(1.45, 0.04, 1.15);
    Object.values(slotMap).forEach((zData) => {
      zData.slots.forEach(([sx, sy, sz], idx) => {
        const occupied = idx < zData.count;
        const mat = new THREE.MeshBasicMaterial({
          color: occupied ? 0xf59e0b : 0x10b981,
          transparent: true,
          opacity: occupied ? 0.18 : 0.35
        });
        const pad = new THREE.Mesh(markerGeo.clone(), mat);
        pad.position.set(zData.baseX + sx, Math.max(0.05, sy - 0.52), sz);
        this.slotIndicatorGroup.add(pad);
      });
    });
    markerGeo.dispose();
  }

  createPalletMesh(batch, isFefo) {
    const group = new THREE.Group();

    // 1. Wooden Euro-Pallet base with deckboards
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.9 });
    const palletBase = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 1.1), woodMat);
    palletBase.castShadow = true;
    palletBase.receiveShadow = true;
    group.add(palletBase);

    // 2. Corrugated Product Cartons with shrink-wrap finish
    const boxColor = isFefo ? 0xf59e0b : (batch.zoneName === "Freezer" ? 0x0284c7 : (batch.zoneName === "Chiller" ? 0x059669 : 0xb45309));
    const boxMat = new THREE.MeshStandardMaterial({
      color: boxColor,
      roughness: 0.4,
      metalness: 0.2,
      emissive: isFefo ? 0xf59e0b : 0x000000,
      emissiveIntensity: isFefo ? 0.75 : 0.0
    });
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.90, 0.95), boxMat);
    box.position.y = 0.55;
    box.castShadow = true;
    group.add(box);

    // 3. Shipping & Batch Label Decal
    const labelCanvas = document.createElement("canvas");
    labelCanvas.width = 256;
    labelCanvas.height = 128;
    const lctx = labelCanvas.getContext("2d");
    lctx.fillStyle = "#f8fafc";
    lctx.fillRect(0, 0, 256, 128);
    lctx.fillStyle = "#0f172a";
    lctx.font = "bold 26px sans-serif";
    lctx.fillText(batch.batchId, 16, 36);
    lctx.font = "20px sans-serif";
    lctx.fillText(batch.productName, 16, 70);
    lctx.font = "16px sans-serif";
    lctx.fillStyle = "#dc2626";
    lctx.fillText("EXP: " + batch.expiryDate, 16, 105);

    const labelTex = new THREE.CanvasTexture(labelCanvas);
    const labelMat = new THREE.MeshBasicMaterial({ map: labelTex });
    const labelPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.4), labelMat);
    labelPlane.position.set(0, 0.55, 0.49);
    group.add(labelPlane);

    group.userData = {
      type: "batchPallet",
      batchId: batch.batchId,
      batch: batch,
      boxMesh: box
    };

    return group;
  }

  updatePalletHighlight(group, isFefo) {
    const box = group.userData.boxMesh;
    if (box) {
      const defaultColor = (group.userData.batch?.zoneName === "Freezer" ? 0x0284c7 : (group.userData.batch?.zoneName === "Chiller" ? 0x059669 : 0xb45309));
      box.material.color.setHex(isFefo ? 0xf59e0b : defaultColor);
      box.material.emissive.setHex(isFefo ? 0xf59e0b : 0x000000);
      box.material.emissiveIntensity = isFefo ? 0.75 : 0.0;
    }
  }

  /**
   * AGV Transportation Animation connected to real FEFO Dispatch.
   */
  animateDispatchWithAGV(batchId, onComplete) {
    const mesh = this.palletMeshes.get(batchId);
    if (!mesh || !this.agvVehicle) {
      if (onComplete) onComplete();
      return;
    }

    const agv = this.agvVehicle.group;
    const startX = agv.position.x;
    const startZ = agv.position.z;
    const targetX = mesh.position.x;
    const targetZ = mesh.position.z + 1.2;

    // Update AGV telemetry
    this.agvVehicle.status = "EN_ROUTE_TO_RACK";
    this.agvVehicle.speed = 2.8;
    this.agvVehicle.targetSlot = `${mesh.userData.batch?.zoneName || "Rack"}-${batchId}`;
    this.updateAgvTelemetryHUD();

    // Render glowing waypoint trail
    if (this.agvTrailMesh) {
      const trailPoints = [
        new THREE.Vector3(startX, 0.06, startZ),
        new THREE.Vector3(startX, 0.06, 16.5),
        new THREE.Vector3(targetX, 0.06, 16.5),
        new THREE.Vector3(targetX, 0.06, targetZ)
      ];
      this.agvTrailMesh.geometry.setFromPoints(trailPoints);
      this.agvTrailMesh.visible = true;
    }

    // Smooth camera zoom towards target batch
    this.focusCameraOn(mesh.position.x, mesh.position.y + 1, mesh.position.z + 6);

    // Drive AGV along waypoint track
    const driveDuration = 1400;
    const t0 = performance.now();

    const driveToRack = (now) => {
      const elapsed = now - t0;
      const progress = Math.min(elapsed / driveDuration, 1.0);
      const ease = 0.5 - Math.cos(progress * Math.PI) / 2;

      // Follow L-shaped waypoint path (along Z=16.5, then up into aisle)
      if (progress < 0.5) {
        const p1 = progress * 2;
        agv.position.x = startX + (targetX - startX) * p1;
        agv.position.z = 16.5;
      } else {
        const p2 = (progress - 0.5) * 2;
        agv.position.x = targetX;
        agv.position.z = 16.5 + (targetZ - 16.5) * p2;
      }

      if (progress < 1.0) {
        requestAnimationFrame(driveToRack);
      } else {
        // Step 2: Raise lifting forks carriage and pick up pallet
        this.agvVehicle.status = "LIFTING_PALLET";
        this.agvVehicle.speed = 0.6;
        this.updateAgvTelemetryHUD();

        const liftT0 = performance.now();
        const liftDuration = 500;
        const liftFork = (nowL) => {
          const lprog = Math.min((nowL - liftT0) / liftDuration, 1.0);
          const lease = 0.5 - Math.cos(lprog * Math.PI) / 2;
          if (this.agvVehicle.forks) {
            this.agvVehicle.forks.position.y = lease * 0.5;
          }
          mesh.position.y = (mesh.userData.baseY || mesh.position.y) + lease * 0.5;

          if (lprog < 1.0) {
            requestAnimationFrame(liftFork);
          } else {
            // Step 3: Drive back to dispatch dock
            this.agvVehicle.status = "DISPATCHING_TO_DOCK";
            this.agvVehicle.speed = 2.8;
            this.updateAgvTelemetryHUD();

            const t1 = performance.now();
            const driveToDock = (now2) => {
              const el2 = now2 - t1;
              const prog2 = Math.min(el2 / driveDuration, 1.0);
              const ease2 = 0.5 - Math.cos(prog2 * Math.PI) / 2;

              if (prog2 < 0.5) {
                const p1 = prog2 * 2;
                agv.position.z = targetZ + (16.5 - targetZ) * p1;
                agv.position.x = targetX;
              } else {
                const p2 = (prog2 - 0.5) * 2;
                agv.position.x = targetX + (0 - targetX) * p2;
                agv.position.z = 16.5 + (21.0 - 16.5) * p2;
              }

              mesh.position.x = agv.position.x;
              mesh.position.z = agv.position.z + 1.2;

              if (prog2 < 1.0) {
                requestAnimationFrame(driveToDock);
              } else {
                // Step 4: Lower forks and complete dispatch
                this.agvVehicle.status = "UNLOADING";
                this.updateAgvTelemetryHUD();

                if (this.agvVehicle.forks) {
                  this.agvVehicle.forks.position.y = 0;
                }
                if (this.agvTrailMesh) {
                  this.agvTrailMesh.visible = false;
                }
                this.agvVehicle.status = "IDLE";
                this.agvVehicle.speed = 0.0;
                this.agvVehicle.targetSlot = "DOCK";
                this.updateAgvTelemetryHUD();

                this.scene.remove(mesh);
                this.palletMeshes.delete(batchId);
                if (onComplete) onComplete();
              }
            };
            requestAnimationFrame(driveToDock);
          }
        };
        requestAnimationFrame(liftFork);
      }
    };
    requestAnimationFrame(driveToRack);
  }

  updateAgvTelemetryHUD() {
    const el = document.getElementById("agv-telemetry-status");
    if (el && this.agvVehicle) {
      el.textContent = `${this.agvVehicle.status} (${this.agvVehicle.speed.toFixed(1)} m/s)`;
    }
  }

  updateZoneTemperatures(zonesData) {
    zonesData.forEach((z) => {
      const obj = this.zoneObjects[z.zoneName];
      if (!obj) return;

      const temp = z.currentTemperature;
      const target = z.targetTemperature;
      const diff = Math.abs(temp - target);
      obj.currentTemp = temp;

      // Status indicator bulb
      if (diff <= 2.0) {
        obj.bulb.material.color.setHex(0x10b981);
        obj.bulb.material.emissive.setHex(0x10b981);
        this.zoneAlertLevels[z.zoneName] = "NORMAL";
      } else if (diff <= 5.0) {
        obj.bulb.material.color.setHex(0xf59e0b);
        obj.bulb.material.emissive.setHex(0xf59e0b);
        this.zoneAlertLevels[z.zoneName] = "WARNING";
      } else {
        obj.bulb.material.color.setHex(0xf43f5e);
        obj.bulb.material.emissive.setHex(0xf43f5e);
        this.zoneAlertLevels[z.zoneName] = "CRITICAL";
      }

      this.isCoolingActive[z.zoneName] = z.compressorOn;
    });

    if (this.heatmapMode) {
      this.applyHeatmapMaterials();
    }
  }

  // =========================================================================
  // THERMAL HEATMAP MODE (Shader / Dynamic Color Gradient)
  // =========================================================================
  toggleHeatmap(enabled) {
    this.heatmapMode = enabled;
    this.applyHeatmapMaterials();
  }

  getThermalColorForTemp(temp) {
    if (temp <= -15) return 0x1e3a8a; // Subzero Deep Blue
    if (temp <= -2)  return 0x0284c7; // Cold Blue
    if (temp <= 5)   return 0x06b6d4; // Cyan Chiller
    if (temp <= 12)  return 0x10b981; // Emerald
    if (temp <= 22)  return 0x84cc16; // Lime Ambient
    if (temp <= 27)  return 0xf59e0b; // Amber Warning
    return 0xef4444;                  // Crimson Critical
  }

  applyHeatmapMaterials() {
    Object.keys(this.zoneObjects).forEach((zoneName) => {
      const zone = this.zoneObjects[zoneName];
      if (!zone) return;

      const temp = zone.currentTemp !== undefined ? zone.currentTemp : zone.targetTemp;
      const thermalHex = this.getThermalColorForTemp(temp);

      if (this.heatmapMode) {
        if (zone.platform && !zone.platform.userData.origMat) {
          zone.platform.userData.origMat = zone.platform.material;
        }
        if (zone.platform) {
          zone.platform.material = new THREE.MeshStandardMaterial({
            color: thermalHex,
            emissive: thermalHex,
            emissiveIntensity: 0.45,
            roughness: 0.35
          });
        }
        for (const [, mesh] of this.palletMeshes.entries()) {
          if (mesh.userData.batch && mesh.userData.batch.zoneName === zoneName) {
            const box = mesh.userData.boxMesh;
            if (box) {
              if (!box.userData.origMat) box.userData.origMat = box.material;
              box.material = new THREE.MeshStandardMaterial({
                color: thermalHex,
                emissive: thermalHex,
                emissiveIntensity: 0.65,
                roughness: 0.3
              });
            }
          }
        }
      } else {
        if (zone.platform && zone.platform.userData.origMat) {
          zone.platform.material = zone.platform.userData.origMat;
          delete zone.platform.userData.origMat;
        }
        for (const [, mesh] of this.palletMeshes.entries()) {
          const box = mesh.userData.boxMesh;
          if (box && box.userData.origMat) {
            box.material = box.userData.origMat;
            delete box.userData.origMat;
          }
        }
      }
    });
  }

  // =========================================================================
  // INTERACTIVE THERMAL BREACH SIMULATOR (Physical Door Open + Vapor Storm)
  // =========================================================================
  triggerThermalBreach(zoneName) {
    const zone = this.zoneObjects[zoneName];
    if (!zone) return;

    this.focusCameraOn(zone.group.position.x, 4.0, 16.0);

    // 1. Physically lower rolling shutter door down to ground
    if (zone.door) {
      zone.door.visible = true;
      const startY = zone.door.position.y;
      const startScaleY = zone.door.scale.y;
      const targetY = 6.9; // Lowered
      const t0 = performance.now();
      const openAnim = (now) => {
        const p = Math.min((now - t0) / 1000, 1.0);
        zone.door.position.y = startY + (targetY - startY) * p;
        zone.door.scale.y = startScaleY + (1.0 - startScaleY) * p;
        if (p < 1.0) requestAnimationFrame(openAnim);
      };
      requestAnimationFrame(openAnim);
    }

    // 2. Vapor Storm: spawn rapid cold-vapor burst rushing outward
    const burstCount = 120;
    const burstGeo = new THREE.BufferGeometry();
    const burstPos = new Float32Array(burstCount * 3);
    const burstVel = [];
    for (let i = 0; i < burstCount; i++) {
      burstPos[i * 3] = zone.group.position.x + (Math.random() - 0.5) * 16.0;
      burstPos[i * 3 + 1] = 1.0 + Math.random() * 8.0;
      burstPos[i * 3 + 2] = 12.0 + Math.random() * 2.0;
      burstVel.push({
        vx: (Math.random() - 0.5) * 0.05,
        vy: -0.01 - Math.random() * 0.03,
        vz: 0.08 + Math.random() * 0.12
      });
    }
    burstGeo.setAttribute("position", new THREE.BufferAttribute(burstPos, 3));
    const burstMat = new THREE.PointsMaterial({
      color: 0xe0f2fe,
      size: 0.45,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending
    });
    const burstPoints = new THREE.Points(burstGeo, burstMat);
    this.scene.add(burstPoints);

    const burstStart = performance.now();
    const animateBurst = (now) => {
      const elapsed = (now - burstStart) / 1000;
      const pos = burstGeo.attributes.position.array;
      for (let i = 0; i < burstCount; i++) {
        pos[i * 3] += burstVel[i].vx;
        pos[i * 3 + 1] += burstVel[i].vy;
        pos[i * 3 + 2] += burstVel[i].vz;
      }
      burstGeo.attributes.position.needsUpdate = true;
      burstMat.opacity = Math.max(0, 0.95 - elapsed * 0.15);
      if (elapsed < 6.0) {
        requestAnimationFrame(animateBurst);
      } else {
        this.scene.remove(burstPoints);
        burstGeo.dispose();
        burstMat.dispose();
      }
    };
    requestAnimationFrame(animateBurst);

    // 3. Drive zone fans at overdrive max RPM
    this.coolingFans.forEach((f) => {
      if (f.zone === zoneName) {
        f.overdrive = true;
      }
    });

    // 4. Flash status bulb red
    zone.bulb.material.color.setHex(0xef4444);
    zone.bulb.material.emissive.setHex(0xef4444);
    zone.bulb.material.emissiveIntensity = 2.4;

    // 5. Automatically reset door after 9 seconds
    setTimeout(() => {
      if (zone.door) {
        const currY = zone.door.position.y;
        const currScaleY = zone.door.scale.y;
        const closeT0 = performance.now();
        const closeAnim = (now) => {
          const p = Math.min((now - closeT0) / 1400, 1.0);
          zone.door.position.y = currY + (13.9 - currY) * p;
          zone.door.scale.y = currScaleY + (0.03 - currScaleY) * p;
          if (p < 1.0) requestAnimationFrame(closeAnim);
          else {
            zone.door.visible = false;
            this.coolingFans.forEach((f) => {
              if (f.zone === zoneName) f.overdrive = false;
            });
          }
        };
        requestAnimationFrame(closeAnim);
      }
    }, 9000);
  }

  highlightSensor(sensorId) {
    const sensor = this.sensorNodes.get(sensorId);
    if (!sensor) return;

    this.focusCameraOn(sensor.position.x, sensor.position.y, sensor.position.z + 5);
    sensor.material.emissive.setHex(0xf43f5e);
    sensor.material.emissiveIntensity = 1.6;

    setTimeout(() => {
      if (sensor) {
        sensor.material.emissive.setHex(0x0284c7);
        sensor.material.emissiveIntensity = 0.8;
      }
    }, 4500);
  }

  highlightBatch(batchId) {
    const mesh = this.palletMeshes.get(batchId);
    if (!mesh) return;

    this.focusCameraOn(mesh.position.x, mesh.position.y + 1, mesh.position.z + 6);
    const box = mesh.userData.boxMesh;
    if (box) {
      const origColor = box.material.emissive.getHex();
      box.material.emissive.setHex(0xf59e0b);
      box.material.emissiveIntensity = 1.0;
      setTimeout(() => {
        box.material.emissive.setHex(origColor);
        box.material.emissiveIntensity = 0.6;
      }, 3000);
    }
  }

  focusCameraOn(x, y, z, camX, camY, camZ) {
    const startPos = this.camera.position.clone();
    const targetPos = (camX !== undefined && camY !== undefined && camZ !== undefined)
      ? new THREE.Vector3(camX, camY, camZ)
      : new THREE.Vector3(x, y + 8.0, z + 18.0);
    const startTarget = this.controls.target.clone();
    const endTarget = new THREE.Vector3(x, y, z);
    const startTime = performance.now();
    const duration = 900;

    const animateCam = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1.0);
      const ease = 0.5 - Math.cos(progress * Math.PI) / 2;

      this.camera.position.lerpVectors(startPos, targetPos, ease);
      this.controls.target.lerpVectors(startTarget, endTarget, ease);

      if (progress < 1.0) {
        requestAnimationFrame(animateCam);
      }
    };
    requestAnimationFrame(animateCam);
  }

  onPointerClick(event) {
    if (this.pointerDownPos) {
      const dx = event.clientX - this.pointerDownPos.x;
      const dy = event.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) > 8) return; // Ignore touch drag / orbit release
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(this.scene.children, true);

    if (intersects.length > 0) {
      let target = intersects[0].object;
      while (target && !target.userData.type && target.parent) {
        target = target.parent;
      }

      if (target && target.userData) {
        this.onSelect(target.userData);
      }
    }
  }

  onWindowResize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight || 470;
    if (w <= 0 || h <= 0) return;
    const aspect = w / h;
    if (this.camera.isPerspectiveCamera) {
      this.camera.aspect = aspect;
    } else if (this.camera.isOrthographicCamera) {
      const orthoH = this.viewMode === "ortho-front" ? 18 : 26;
      const orthoW = orthoH * aspect;
      this.camera.left = -orthoW;
      this.camera.right = orthoW;
      this.camera.top = orthoH;
      this.camera.bottom = -orthoH;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.qualityPreference === "auto") {
      const nextQ = this.resolveEffectiveQuality("auto");
      if (nextQ !== this.activeQuality) {
        this.setQualityProfile("auto");
      }
    }
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    const delta = Math.min(this.clock.getDelta(), 0.1);
    const time = this.clock.getElapsedTime();
    this.frameCounter++;

    // 1. Rotate active cooling fan impellers (accelerating when cooling)
    this.coolingFans.forEach((item) => {
      const speed = item.overdrive ? 30.0 : (this.isCoolingActive[item.zone] ? 18.0 : 1.2);
      item.fan.rotation.z += speed * delta;
    });

    // 2. Animate cold vapor particle systems (density scaled by quality profile)
    this.vaporEmitters.forEach(({ points, zone, count }) => {
      const active = this.isCoolingActive[zone];
      points.visible = active;
      if (active) {
        const activeCount = Math.max(15, Math.floor(count * this.particleDensityScale));
        const pos = points.geometry.attributes.position.array;
        for (let i = 1; i < activeCount * 3; i += 3) {
          pos[i] -= 0.8 * delta;
          if (pos[i] < 0.4) {
            pos[i] = 10.0;
          }
        }
        points.geometry.attributes.position.needsUpdate = true;
      }
    });

    // 3. AGV Safety Strobe & Alert Bulb Pulse
    if (this.agvVehicle && this.agvVehicle.beacon) {
      this.agvVehicle.beacon.material.emissiveIntensity = 0.6 + Math.sin(time * 8) * 0.8;
    }
    Object.entries(this.zoneObjects).forEach(([zoneName, zObj]) => {
      if (!zObj?.bulb?.material) return;
      const lvl = this.zoneAlertLevels[zoneName] || "NORMAL";
      zObj.bulb.material.emissiveIntensity = lvl === "CRITICAL"
        ? 1.0 + Math.abs(Math.sin(time * 7)) * 2.0
        : (lvl === "WARNING" ? 1.1 + Math.abs(Math.sin(time * 4)) * 1.1 : 1.5);
    });

    // 4. Orbit controls update
    if (this.controls) {
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);

    // 5. Draw 2D Minimap with Cohen-Sutherland Line Clipping (throttled on mobile/eco)
    if (this.frameCounter % this.minimapStride === 0) {
      this.drawMinimap();
    }

    // 6. Performance Metrics HUD
    this.frameCount = (this.frameCount || 0) + 1;
    if (!this.lastFpsUpdate) this.lastFpsUpdate = time;
    if (time - this.lastFpsUpdate >= 0.5) {
      const fps = Math.round(this.frameCount / (time - this.lastFpsUpdate));
      this.frameCount = 0;
      this.lastFpsUpdate = time;
      const fpsBadge = document.getElementById("fps-counter-badge");
      if (fpsBadge && this.renderer.info) {
        const polys = this.renderer.info.render.triangles.toLocaleString();
        fpsBadge.textContent = `${fps} FPS | ${polys} Polys | ${this.palletMeshes.size} Pallets | ${this.activeQuality.toUpperCase()}`;
      }
    }
  }
}
