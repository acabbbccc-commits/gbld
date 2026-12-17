import * as THREE from 'three';

const ROUTE_COLORS = [0x35d0ba, 0xffbe55, 0x85a9ff, 0xff7185, 0xc488ff, 0x9be15d, 0xff8f4a, 0x5de0ff];
const CURVE_SAMPLES = 600;

function createRouteLine(curve, color, dashed) {
    const material = dashed
        ? new THREE.LineDashedMaterial({ color, dashSize: 5, gapSize: 3, transparent: true, opacity: 0.96 })
        : new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.96, depthTest: true });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(CURVE_SAMPLES)), material);
    if (dashed) line.computeLineDistances();
    line.renderOrder = 3;
    return line;
}

function createMarker(position, color, radius) {
    const marker = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 12, 12),
        new THREE.MeshBasicMaterial({ color })
    );
    marker.position.fromArray(position);
    return marker;
}

export function createRoutePreview(scene) {
    const group = new THREE.Group();
    scene.add(group);

    function clear() {
        for (const object of [...group.children]) {
            group.remove(object);
            object.traverse(child => {
                child.geometry?.dispose();
                if (Array.isArray(child.material)) child.material.forEach(material => material.dispose());
                else child.material?.dispose();
            });
        }
    }

    function render(routes, generator) {
        clear();
        return routes.map((route, index) => {
            const color = ROUTE_COLORS[index % ROUTE_COLORS.length];
            group.add(
                createRouteLine(generator.makeCurve(route.pathPoints), color, false),
                createRouteLine(generator.makeCurve(route.bossRoute.pathPoints), color, true),
                createMarker(route.pathPoints[0], color, 4),
                createMarker(route.pathPoints.at(-1), 0xffcf33, 3),
                createMarker(route.bossRoute.pathPoints.at(-1), 0xffffff, 3)
            );
            return { color, label: route.name + ' — Skirmish ' + Math.round(route.totalLength) + ' m / Boss ' +
                Math.round(route.bossRoute.totalLength) + ' m / near the skirmish route ' +
                (route.bossRoute.overlapRatio * 100).toFixed(1) + '%' };
        });
    }

    return { group, clear, render };
}
