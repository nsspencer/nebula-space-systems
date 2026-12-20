import org.hipparchus.geometry.euclidean.threed.Vector3D;
import org.hipparchus.ode.nonstiff.DormandPrince853Integrator;
import org.orekit.bodies.OneAxisEllipsoid;
import org.orekit.forces.radiation.IsotropicRadiationSingleCoefficient;
import org.orekit.forces.radiation.SolarRadiationPressure;
import org.orekit.propagation.SpacecraftState;
import org.orekit.utils.ExtendedPositionProvider;

/**
 * Reference convergence experiment. Preserve all Orekit forces, events and
 * spacecraft states. Track the range of illumination encountered in each
 * trial step. Require shorter integration steps while illumination varies.
 */
public final class LightAwareDP853 extends DormandPrince853Integrator {
    private final double ceiling;
    private double low = 1, high = 0;
    private long shortened;

    public LightAwareDP853(double max, double[] absolute, double[] relative, double ceiling) {
        super(1e-6, max, absolute, relative);
        this.ceiling = ceiling;
    }

    public SolarRadiationPressure radiation(ExtendedPositionProvider sun, OneAxisEllipsoid earth) {
        return new SolarRadiationPressure(149597870700.0, 4.56e-6, sun, earth,
                new IsotropicRadiationSingleCoefficient(.4, 1.3)) {
            @Override
            public Vector3D acceleration(SpacecraftState state, double[] parameters) {
                final double fraction = super.getLightingRatio(state);
                low = Math.min(low, fraction);
                high = Math.max(high, fraction);
                return super.acceleration(state, parameters);
            }
        };
    }

    @Override
    protected double estimateError(double[][] stages, double[] y0, double[] y1, double dt) {
        final double ordinary = super.estimateError(stages, y0, y1, dt);
        final boolean varying = high > low || (high > 0 && high < 1);
        low = 1;
        high = 0;
        if (varying && Math.abs(dt) > ceiling) {
            if (ordinary < 1) shortened++;
            return Math.max(ordinary, Math.pow(dt / ceiling, 8));
        }
        return ordinary;
    }

    public long getShortenedCount() { return shortened; }
}
