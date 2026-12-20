import java.util.stream.Stream;
import org.orekit.bodies.OneAxisEllipsoid;
import org.orekit.forces.radiation.IsotropicRadiationSingleCoefficient;
import org.orekit.forces.radiation.SolarRadiationPressure;
import org.orekit.propagation.events.EventDetector;
import org.orekit.utils.ExtendedPositionProvider;

/** Diagnostic ablation only. Preserve the force, remove SRP event restarts. */
public final class ContinuousPressure extends SolarRadiationPressure {
    public ContinuousPressure(ExtendedPositionProvider sun, OneAxisEllipsoid earth) {
        super(149597870700.0, 4.56e-6, sun, earth,
              new IsotropicRadiationSingleCoefficient(.4, 1.3));
    }
    @Override
    public Stream<EventDetector> getEventDetectors() {
        return Stream.empty();
    }
}
