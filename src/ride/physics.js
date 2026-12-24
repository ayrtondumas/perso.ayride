export const RIDER={rho:1.225,cda:0.32,crr:0.004,mass:83,wheelMass:2,g:9.81};

const resistance=(grade,r)=>{const th=Math.atan(grade);return(r.crr*Math.cos(th)+Math.sin(th))*r.mass*r.g;};

// Steady speed in m/s at `watts` on `grade` (rise over run); downhill you roll even without pedalling.
export function speedFromPower(watts,grade=0,r=RIDER){
  const b=resistance(grade,r),a=0.5*r.rho*r.cda,P=Math.max(0,watts||0);
  if(P<=0&&b>=0)return 0;
  let v=40;
  for(let i=0;i<40;i++)v-=(a*v*v*v+b*v-P)/(3*a*v*v+b);
  return Math.max(0,v);
}

// Pedal force is P/v, floored at a walking pace so it stays finite from a standstill; a higher floor caps the force
// below what a steep climb needs and the rider stalls at 0 km/h (200 W on 17 %).
const DRIVE_FLOOR=0.5;

// Net acceleration in m/s²: pedal force minus drag, rolling resistance and gravity.
export function acceleration(watts,v,grade=0,r=RIDER){
  const drive=Math.max(0,watts||0)/Math.max(DRIVE_FLOOR,v);
  const drag=0.5*r.rho*r.cda*v*v;
  return(drive-drag-resistance(grade,r))/(r.mass+r.wheelMass);
}
