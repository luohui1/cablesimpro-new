from math import pi, sqrt

import pytest

from cablesim_iec60287.air import AirRating, _solve_at_limit, calculate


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
            "support": "ladder_cleats",
            "wall_clearance_m": 0.02,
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


def test_free_air_table_three_and_rating_balance_match_independent_substitution():
    rated = calculate(example())["rating"]
    # IEC 60287-2-1:2023 Table 3, installation 3 (three cables in trefoil):
    # h = Z / De**Cg + E, with Z=0.96, E=1.25 and Cg=0.20 for a black surface.
    expected_h = 0.96 / rated["diameter_m"] ** 0.20 + 1.25
    assert abs(rated["heat_transfer_coefficient"] - expected_h) < 1e-12

    # Independently substitute the IEC 60287-1-1:2023 steady current-rating
    # equation using the returned thermal/electrical intermediates.
    delta_theta = rated["conductor_limit_c"] - rated["ambient_temperature_c"]
    numerator = delta_theta - rated["dielectric_loss_w_m"] * (
        0.5 * rated["t1_k_m_w"] + rated["t3_k_m_w"] + rated["t4_air_k_m_w"]
    ) - rated["solar_temperature_rise_k"]
    denominator = rated["ac_resistance_ohm_m"] * rated["t1_k_m_w"] + (
        rated["ac_resistance_ohm_m"] * (1 + rated["lambda1"])
        * (rated["t3_k_m_w"] + rated["t4_air_k_m_w"])
    )
    expected_current = sqrt(numerator / denominator)
    assert abs(rated["ampacity_a"] - expected_current) <= max(1e-7, expected_current * 1e-9)


@pytest.mark.parametrize("solar", [False, True])
def test_free_air_operating_temperature_inverts_forward_capacity(solar):
    rating = example(solar=solar)
    rated = calculate(rating)["rating"]["ampacity_a"]
    previous = rating.ambient_temperature_c
    for fraction in (0.05, 0.25, 0.5, 0.75, 0.9, 1.0):
        current = fraction * rated
        point = calculate(rating, current)["operating"]
        temperature = point["conductor_temperature_c"]
        assert point["status"] == "within_limit"
        assert previous < temperature <= rating.max_conductor_temperature_c
        assert point["temperature_margin_k"] == pytest.approx(rating.max_conductor_temperature_c - temperature)
        # The returned upper bound carries the load; at higher loads the
        # inverse reaches the nameplate temperature instead of ambient.
        assert _solve_at_limit(rating, temperature)["ampacity_a"] >= current
        if fraction >= 0.25:
            assert _solve_at_limit(rating, temperature - 0.01)["ampacity_a"] < current
        previous = temperature
    assert previous == pytest.approx(rating.max_conductor_temperature_c, abs=0.01)
    assert calculate(rating, rated + 1)["operating"]["status"] == "above_limit"
    assert calculate(rating, 0)["operating"]["conductor_temperature_c"] is None
