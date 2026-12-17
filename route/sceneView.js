import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const GROUND_SIZE = 900;
const BACKGROUND_COLOR = 0x1a1a1a;

export function createSceneView() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BACKGROUND_COLOR);
    scene.fog = new THREE.FogExp2(BACKGROUND_COLOR, 0.0008);
    const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 1, 5000);
    camera.position.set(0, 260, 340);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    document.body.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 12, 0);
    controls.enableDamping = true;
    scene.add(new THREE.AmbientLight(0xffffff, 1.35));
    const sunlight = new THREE.DirectionalLight(0xffffff, 1.5);
    sunlight.position.set(200, 500, 300);
    scene.add(sunlight);
    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
        new THREE.MeshBasicMaterial({ color: 0x252c31 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.5;
    scene.add(ground);

    function fitModel(object) {
        const bounds = new THREE.Box3().setFromObject(object);
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const span = Math.max(GROUND_SIZE, size.x, size.z);
        ground.scale.set((size.x + 200) / GROUND_SIZE, (size.z + 200) / GROUND_SIZE, 1);
        ground.position.set(center.x, -0.5, center.z);
        controls.target.set(center.x, 12, center.z);
        camera.position.set(center.x, span * 0.6, center.z + span * 0.8);
        camera.far = Math.max(5000, span * 3);
        camera.updateProjectionMatrix();
        scene.fog.density = 0.0008 * GROUND_SIZE / span;
        controls.update();
    }

    function animate() {
        requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
    }

    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    return {
        scene, camera, ground,
        start: animate,
        addModel(object) { fitModel(object); scene.add(object); },
        removeModel(object) { scene.remove(object); },
    };
}
