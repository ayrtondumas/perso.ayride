// swisstopo's approximate WGS84 ↔ LV95 (EPSG:2056) formulas, accurate to about a metre.
export function toLv95(lat,lon){
  const p=(lat*3600-169028.66)/10000,l=(lon*3600-26782.5)/10000;
  return[
    2600072.37+211455.93*l-10938.51*l*p-0.36*l*p*p-44.54*l*l*l,
    1200147.07+308807.95*p+3745.25*l*l+76.63*p*p-194.56*l*l*p+119.79*p*p*p
  ];
}

export function fromLv95(e,n){
  const y=(e-2600000)/1e6,x=(n-1200000)/1e6;
  const l=2.6779094+4.728982*y+0.791484*y*x+0.1306*y*x*x-0.0436*y*y*y;
  const p=16.9023892+3.238272*x-0.270978*y*y-0.002528*x*x-0.0447*y*y*x-0.0140*x*x*x;
  return[p*100/36,l*100/36];
}

// Rough LV95 extent of Switzerland, used to decide whether the swisstopo layers can cover a course.
export const SWISS_BOUNDS=[2485000,1075000,2834000,1296000];
export const inSwitzerland=([e,n])=>e>=SWISS_BOUNDS[0]&&e<=SWISS_BOUNDS[2]&&n>=SWISS_BOUNDS[1]&&n<=SWISS_BOUNDS[3];

const A=6378137,F=1/298.257223563,E2=F*(2-F);

// ECEF (metres) to WGS84 lat/lon (degrees) and ellipsoidal height (Bowring).
export function ecefToGeodetic(x,y,z){
  const b=A*(1-F),ep2=(A*A-b*b)/(b*b),p=Math.hypot(x,y),th=Math.atan2(z*A,p*b);
  const lat=Math.atan2(z+ep2*b*Math.sin(th)**3,p-E2*A*Math.cos(th)**3),lon=Math.atan2(y,x);
  const N=A/Math.sqrt(1-E2*Math.sin(lat)**2);
  return[lat*180/Math.PI,lon*180/Math.PI,p/Math.cos(lat)-N];
}
