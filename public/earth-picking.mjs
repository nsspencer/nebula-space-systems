import { Vector3, MathUtils } from 'three';

// Same oblate surface and Earth-fixed axes as the globe shader. Inputs use
// CSS pixels and the camera matrices of the frame the user actually sees.
const polar = 6356.752 / 6378.137;

export function pickEarth(camera, width, height, x, y) {
  if (!(width > 0 && height > 0 && x >= 0 && x <= width && y >= 0 && y <= height)) return null;
  const origin = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  // Unproject in camera space first. Subtracting the eye from a world-space
  // near-plane point would lose precision at the widest orbital scales.
  const ray = new Vector3(2 * x / width - 1, 1 - 2 * y / height, 0)
    .applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
  // Stretch the ellipsoid to a unit sphere and take the nearer intersection.
  origin.y /= polar;
  ray.y /= polar;
  const b = -origin.dot(ray);
  const c = origin.lengthSq() - 1;
  const discriminant = b * b - ray.lengthSq() * c;
  if (b <= 0 || c <= 0 || discriminant < 0) return null;
  const hit = origin.addScaledVector(ray, c / (b + Math.sqrt(discriminant)));
  const horizontal = Math.hypot(hit.x, hit.z);
  return {
    latitude: MathUtils.radToDeg(Math.atan2(hit.y / polar, horizontal)),
    longitude: horizontal < 1e-12 ? 0 : MathUtils.radToDeg(Math.atan2(-hit.z, hit.x)),
  };
}

export function projectEarth(camera, width, height, site) {
  if (!(width > 0 && height > 0) || !Number.isFinite(site?.latitude) || !Number.isFinite(site.longitude)
    || Math.abs(site.latitude) > 90 || Math.abs(site.longitude) > 180) return null;
  const lat = MathUtils.degToRad(site.latitude), lon = MathUtils.degToRad(site.longitude);
  const normal = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
  const point = normal.clone();
  point.y *= polar * polar;
  point.divideScalar(Math.sqrt(point.dot(normal)));
  // A geodetic surface normal defines the tangent plane at the point. An
  // eye below that plane cannot see it, even if it projects onto the disc.
  const toEye = new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(point);
  if (toEye.dot(normal) < 0) return null;
  point.project(camera);
  // The narrowest lens amplifies floating-point error for picks on the rim.
  if (!(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1 + 1e-10)) return null;
  return {
    x: MathUtils.clamp((1 + point.x) * width / 2, 0, width),
    y: MathUtils.clamp((1 - point.y) * height / 2, 0, height),
  };
}
