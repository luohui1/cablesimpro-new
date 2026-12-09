from math import pi

from cablesim_iec60287.air import AirRating, calculate


def example(*, solar=False):
    return AirRating.model_validate({
        "schema_version": "cablesim.iec60287.air-rating/1",
        "frequency_hz": 50.0,
        "phase_voltage_v": 6350.0,
        "max_conductor_temperature_c": 90.0,
        "ambient_temperature_c": 25.0,
        "conductor": {
            "diameter_m": 0.015,
            "r20_ohm_m": 1.2e-4,
            "alpha20_per_k": 0.00393,
            "ks": 0.3,
            "kp": 0.3,
        },
        "insulation": {
            "inner_screen_thickness_m": 0.0005,
            "thickness_m": 0.005,
            "outer_screen_thickness_m": 0.0005,
            "relative_permittivity": 2.3,
            "tan_delta": 0.0004,
            "inner_screen_rho_k_m_w": 3.5,
            "rho_k_m_w": 3.5,
            "outer_screen_rho_k_m_w": 3.5,
        },
        "sheath": {
            "geometry": "smooth_tube",
            "thickness_m": 0.001,
            "resistivity20_ohm_m": 1.72e-8,
            "alpha20_per_k": 0.00393,
        },
        "oversheath": {"thickness_m": 0.002, "rho_k_m_w": 3.5},
        "installation": {
            "support": "ladder_cleats",\n            "wall_clearance_m": 0.02,
            "direct_solar": solar,
            "solar_surface_material": "pvc" if solar else None,
            "solar_irradiance_w_m2": 1000.0,
        },
        "bonding": {"scheme": "both_ends", "eddy": "ignored"},
        "solver": {
            "initial_sheath_temperature_c": 35.0,
            "current_tolerance_a": 0.001,
            "max_iterations": 200,
        },
        "source": "IEC 60287-2-1:2023 Table 3 installation 3; analytic method fixture",
    })


def test_free_air_external_resistance_matches_iec_surface_equation():
    result = calculate(example())
    rated = result["rating"]
    # Independent substitution of IEC 4.2.1.1 T4 using the solved surface rise.
    surface_rise = rated["surface_temperature_c"] - rated["ambient_temperature_c"]
    expected = 1.0 / (
        pi * rated["diameter_m"] * rated["heat_transfer_coefficient"] * surface_rise ** 0.25
    )
    assert abs(rated["t4_air_k_m_w"] - expected) < 1e-10
    assert rated["iterations"] > 1
    assert result["engineering_approval"] is False


def test_direct_solar_reduces_free_air_ampacity():
    shaded = calculate(example(solar=False))["rating"]["ampacity_a"]
    exposed = calculate(example(solar=True))["rating"]["ampacity_a"]
    assert exposed < shaded
