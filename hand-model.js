(function () {
  'use strict';

  const {
    AmbientLight, BufferAttribute, BufferGeometry, CatmullRomCurve3, DirectionalLight,
    Mesh, MeshStandardMaterial, OrthographicCamera, Scene, SphereGeometry, TubeGeometry,
    Vector3, WebGLRenderer,
  } = TefudaThree;

  const defaultView = { yaw: 0.47, pitch: 0.12 };
  const radians = Math.PI / 180;
  // roll tilts the plane a finger bends in toward the palm center; lift raises the
  // thumb in front of the palm as it swings inward (degrees of lift per degree of swing).
  const fingerShapes = [
    { base: [-0.66, -0.53, 0.04], yaw: 55, lengths: [0.61, 0.49, 0.43], width: 0.275, roll: 45, lift: 0.55 },
    { base: [-0.56, 0.78, 0.02], yaw: 1, lengths: [0.83, 0.51, 0.43], width: 0.225 },
    { base: [-0.10, 0.91, 0.01], yaw: 0, lengths: [0.93, 0.61, 0.46], width: 0.235 },
    { base: [0.37, 0.81, -0.02], yaw: -1, lengths: [0.85, 0.53, 0.40], width: 0.216 },
    { base: [0.77, 0.60, -0.05], yaw: -3, lengths: [0.66, 0.40, 0.34], width: 0.187 },
  ];
  const palmProfile = [
    [-1.58, 0.04, 0.018], [-1.54, 0.44, 0.16], [-1.42, 0.51, 0.23],
    [-1.15, 0.54, 0.27], [-0.80, 0.65, 0.32], [-0.51, 0.79, 0.35],
    [-0.17, 0.88, 0.35], [0.16, 0.94, 0.32], [0.47, 0.94, 0.29],
    [0.66, 0.89, 0.26], [0.82, 0.76, 0.22], [0.93, 0.54, 0.17],
    [1.02, 0.29, 0.10], [1.06, 0.03, 0.02],
  ];
  const views = new Map();
  let engine;

  function makeTube(rings, sides) {
    const geometry = new BufferGeometry();
    const vertices = new BufferAttribute(new Float32Array(rings * sides * 3), 3);
    geometry.setAttribute('position', vertices);
    const indices = [];
    for (let ring = 0; ring < rings - 1; ring += 1) {
      for (let side = 0; side < sides; side += 1) {
        const near = ring * sides + side;
        const next = ring * sides + (side + 1) % sides;
        indices.push(near, near + sides, next, next, near + sides, next + sides);
      }
    }
    geometry.setIndex(indices);
    return { geometry, vertices, rings, sides };
  }

  function writeRing(tube, ring, center, side, front, width, depth) {
    for (let index = 0; index < tube.sides; index += 1) {
      const angle = 2 * Math.PI * index / tube.sides;
      const across = Math.cos(angle) * width;
      const height = Math.sin(angle) * depth;
      tube.vertices.setXYZ(ring * tube.sides + index,
        center.x + side.x * across + front.x * height,
        center.y + side.y * across + front.y * height,
        center.z + side.z * across + front.z * height);
    }
  }

  function finishTube(tube) {
    tube.vertices.needsUpdate = true;
    tube.geometry.computeVertexNormals();
    tube.geometry.computeBoundingSphere();
  }

  function makePalm(skin) {
    const palm = makeTube(palmProfile.length, 38);
    palmProfile.forEach(([y, width, depth], index) => {
      writeRing(palm, index, new Vector3(0.035, y, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1), width, depth);
    });
    finishTube(palm);
    return new Mesh(palm.geometry, skin);
  }

  function palmCrease(points, material) {
    const positions = points.map(([x, y]) => {
      const upper = palmProfile.findIndex(section => section[0] >= y);
      const [startY, startWidth, startDepth] = palmProfile[upper - 1];
      const [endY, endWidth, endDepth] = palmProfile[upper];
      const fraction = (y - startY) / (endY - startY);
      const width = startWidth + (endWidth - startWidth) * fraction;
      const depth = startDepth + (endDepth - startDepth) * fraction;
      const z = depth * Math.sqrt(1 - ((x - 0.035) / width) ** 2);
      return new Vector3(x, y, z + 0.004);
    });
    const curve = new CatmullRomCurve3(positions);
    return new Mesh(new TubeGeometry(curve, 32, 0.012, 6), material);
  }

  function startEngine() {
    if (engine !== undefined) return engine;
    try {
      const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setClearColor(0x000000, 0);
      const scene = new Scene();
      const camera = new OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 50);
      const skin = new MeshStandardMaterial({ color: 0xdca17d, roughness: 0.73 });
      const nail = new MeshStandardMaterial({ color: 0xf9c9b5, roughness: 0.51 });
      const crease = new MeshStandardMaterial({ color: 0xb07054, transparent: true, opacity: 0.43 });
      scene.add(new AmbientLight(0xffe7de, 1.65));
      const key = new DirectionalLight(0xfff1e7, 2.05);
      key.position.set(-3, 5, 5);
      scene.add(key);
      const fill = new DirectionalLight(0xe6dcff, 1.35);
      fill.position.set(4, 1, -4);
      scene.add(fill, makePalm(skin));
      scene.add(palmCrease([[-0.59, 0.28], [-0.38, 0.12], [-0.32, -0.17], [-0.42, -0.48], [-0.54, -0.67]], crease));
      scene.add(palmCrease([[-0.60, 0.24], [-0.21, 0.35], [0.06, 0.35], [0.34, 0.30], [0.66, 0.35]], crease));
      scene.add(palmCrease([[-0.18, -0.25], [0.02, -0.14], [0.27, -0.05], [0.63, -0.14]], crease));

      const nailShape = new SphereGeometry(1, 20, 12);
      const fingers = fingerShapes.map(shape => {
        const tube = makeTube(41, 18);
        const nailMesh = new Mesh(nailShape, nail);
        scene.add(new Mesh(tube.geometry, skin), nailMesh);
        return { ...shape, tube, nailMesh };
      });
      engine = { renderer, scene, camera, fingers, lastPose: null, joints: [] };
      renderer.domElement.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        views.clear();
      });
    } catch {
      engine = null;
    }
    return engine;
  }

  function bendFinger(finger, angles) {
    const yaw = (finger.yaw + angles[0]) * radians;
    const lift = Math.max(0, -angles[0]) * (finger.lift ?? 0) * radians;
    const roll = (finger.roll ?? 0) * radians;
    // Frame of the finger root: along the finger, toward its little-finger side, and its bending direction.
    const along = new Vector3(-Math.sin(yaw) * Math.cos(lift), Math.cos(yaw) * Math.cos(lift), Math.sin(lift));
    const across = new Vector3(Math.cos(yaw), Math.sin(yaw), 0);
    const toward = new Vector3().crossVectors(across, along).multiplyScalar(Math.cos(roll)).addScaledVector(across, Math.sin(roll));
    const side = new Vector3().crossVectors(along, toward);
    const joints = [new Vector3(...finger.base)];
    const directions = [];
    let bend = 0;
    for (let index = 0; index < finger.lengths.length; index += 1) {
      bend += angles[index + 1] * radians;
      const direction = along.clone().multiplyScalar(Math.cos(bend)).addScaledVector(toward, Math.sin(bend));
      directions.push(direction);
      joints.push(joints.at(-1).clone().addScaledVector(direction, finger.lengths[index]));
    }

    const points = [joints[0].clone().addScaledVector(directions[0], -0.23), joints[0]];
    for (let index = 0; index < directions.length; index += 1) {
      points.push(joints[index].clone().lerp(joints[index + 1], index === 2 ? 0.79 : 0.48), joints[index + 1]);
    }
    const curve = new CatmullRomCurve3(points);
    const front = new Vector3();
    for (let ring = 0; ring < finger.tube.rings; ring += 1) {
      const t = ring / (finger.tube.rings - 1);
      const root = Math.max(0, 1 - t / 0.17);
      const tip = Math.max(0, (t - 0.72) / 0.28);
      const endRoundness = Math.sqrt(Math.max(0.0001, 1 - Math.max(root, tip) ** 2));
      const width = finger.width * (1 - 0.31 * t) * endRoundness;
      front.crossVectors(side, curve.getTangent(t)).normalize();
      writeRing(finger.tube, ring, curve.getPoint(t), side, front, width, width * 0.89);
    }
    finishTube(finger.tube);

    const lastDirection = directions.at(-1);
    const nailWidth = finger.width * 0.46;
    const nailCenter = joints[2].clone().lerp(joints[3], 0.71);
    front.crossVectors(side, lastDirection).normalize();
    finger.nailMesh.position.copy(nailCenter).addScaledVector(front, -finger.width * 0.48);
    finger.nailMesh.scale.set(nailWidth, finger.lengths[2] * 0.21, 0.028);
    finger.nailMesh.up.copy(lastDirection);
    finger.nailMesh.lookAt(finger.nailMesh.position.clone().add(front));
    return joints;
  }

  function draw(pose, view, width, height, interactive = false) {
    const model = startEngine();
    if (!model || model.renderer.getContext().isContextLost()) return null;
    const { camera, renderer } = model;
    const key = JSON.stringify(pose);
    if (key !== model.lastPose) {
      model.joints = model.fingers.map((finger, index) => bendFinger(finger, pose[index]));
      model.lastPose = key;
    }

    const high = Math.max(1.13, ...model.joints.flat().map(point => point.y));
    const center = new Vector3(0.02, interactive ? 0.59 : (high - 1.58) / 2, 0.15);
    const frame = interactive ? 2.55 : (high + 1.58) * 0.57;
    const aspect = width / height;
    const vertical = Math.max(frame, 1.75 / aspect);
    camera.top = vertical;
    camera.bottom = -vertical;
    camera.left = -vertical * aspect;
    camera.right = vertical * aspect;
    const radius = 9 * Math.cos(view.pitch);
    camera.position.set(center.x + radius * Math.sin(view.yaw), center.y + 9 * Math.sin(view.pitch),
      center.z + radius * Math.cos(view.yaw));
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) renderer.setSize(width, height, false);
    renderer.render(model.scene, camera);

    const markers = interactive ? model.joints.map(points => points.slice(0, 3).map(point => {
      const projected = point.clone().project(camera);
      return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2, depth: projected.z };
    })) : [];
    return { image: renderer.domElement, markers };
  }

  function thumbnail(pose) {
    const key = JSON.stringify(pose);
    if (!views.has(key)) {
      const result = draw(pose, defaultView, 156, 144);
      if (!result) return null;
      if (views.size >= 48) views.delete(views.keys().next().value);
      views.set(key, result.image.toDataURL('image/png'));
    }
    const image = document.createElement('img');
    image.alt = '';
    image.width = 156;
    image.height = 144;
    image.draggable = false;
    image.src = views.get(key);
    return image;
  }

  globalThis.TefudaHandModel = { defaultView, draw, thumbnail };
})();
