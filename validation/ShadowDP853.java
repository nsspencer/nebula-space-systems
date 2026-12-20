import java.util.stream.Stream;
import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.hipparchus.ode.nonstiff.DormandPrince853Integrator;
import org.orekit.bodies.OneAxisEllipsoid;
import org.orekit.forces.radiation.IsotropicRadiationSingleCoefficient;
import org.orekit.forces.radiation.SolarRadiationPressure;
import org.orekit.propagation.SpacecraftState;
import org.orekit.propagation.events.EventDetector;
import org.orekit.utils.ExtendedPositionProvider;

/** Validation only. Integrate the actual continuous Orekit SRP with short
 * steps through penumbra. Do not interpolate and restart at shadow events.
 * Include the FSAL initial point of every trial even on a rejected step. */
public final class ShadowDP853 extends DormandPrince853Integrator {
    private final double ceiling;
    private double low = 1, high = 0;
    private long shortened;
    private final Vector3D[] pos=new Vector3D[64];
    private final double[] light=new double[64];
    private int cursor;
    private boolean detectors;
    public ShadowDP853(double max, double[] absolute, double[] relative, double ceiling) {
        super(1e-6, max, absolute, relative);
        this.ceiling=ceiling;
    }
    public void useDetectors(boolean enabled) { detectors=enabled; }
    public SolarRadiationPressure radiation(ExtendedPositionProvider sun, OneAxisEllipsoid earth) {
        return new SolarRadiationPressure(149597870700.0,4.56e-6,sun,earth,
                new IsotropicRadiationSingleCoefficient(.4,1.3)) {
            @Override
            public Vector3D acceleration(SpacecraftState state, double[] parameters) {
                final Vector3D a=super.acceleration(state,parameters);
                // No extra shadow calculation. Scale by the pressure in full
                // sunlight. Roundoff in a norm must not trigger refinement.
                final double ratio=a.getNorm()*state.getMass()*
                    sun.getPosition(state.getDate(),state.getFrame()).subtract(state.getPosition()).getNormSq()
                    /(149597870700.0*149597870700.0*4.56e-6*.4*1.3);
                pos[cursor]=state.getPosition();
                light[cursor]=ratio;
                cursor=(cursor+1)&63;
                low=Math.min(low,ratio);
                high=Math.max(high,ratio);
                return a;
            }
            @Override
            public Stream<EventDetector> getEventDetectors() {
                return detectors ? super.getEventDetectors() : Stream.empty();
            }
        };
    }
    @Override
    protected double estimateError(double[][] stages, double[] y0, double[] y1, double dt) {
        final double ordinary=super.estimateError(stages,y0,y1,dt);
        for(int i=0;i<pos.length;i++){
            final Vector3D p=pos[i];
            if(p!=null&&p.getX()==y0[0]&&p.getY()==y0[1]&&p.getZ()==y0[2]){
                low=Math.min(low,light[i]);
                high=Math.max(high,light[i]);
                break;
            }
        }
        final boolean mixed=high>1e-10 && low<1-1e-10;
        low=1;
        high=0;
        // On rejection, do not skip the next trial's initial illumination.
        final double h=Math.abs(dt);
        if(mixed && h>ceiling) {
            shortened++;
            return Math.max(ordinary,Math.pow(h/ceiling,8));
        }
        final double err=mixed ? Math.max(ordinary,Math.pow(h/ceiling,8)) : ordinary;
        return err;
    }
    public long getShortenedCount(){return shortened;}
}
