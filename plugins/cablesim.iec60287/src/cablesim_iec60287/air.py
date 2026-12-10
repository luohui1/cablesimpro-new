"""IEC 60287-2-1:2023 free-air thermal boundary for a three-core trefoil group.

The first admitted configuration is three equally loaded single-core cables in
touching trefoil on non-continuous ladder/cleat supports, with at least 0.5 D*e
clearance to an adjacent wall. Other arrangements are rejected, not approximated.
"""
from __future__ import annotations

from math import isfinite, log, pi, sqrt
from typing import Literal

from pydantic import Field, model_validator
from cablesim_sdk.validation import FieldValueError

from .inputs import Bonding, Conductor, Insulation, Oversheath, Sheath, Solver, Strict
from .method import RatingRefused, dielectric_path, electrical, geometry, sheath_loss, t1, t3


SOLAR_ABSORPTION = {
    "bitumen_jute": 0.8,
    "cr": 0.8,
    "pvc": 0.6,
    "pe": 0.4,
}


class AirInstallation(Strict):
    arrangement: Literal["trefoil_touching"] = "trefoil_touching"
    support: Literal["ladder_cleats"]
    wall_clearance_m: float = Field(gt=0, description="Clearance from ladder/cleats to adjacent wall, m")
    surface_condition: Literal["served_or_nonmetallic"] = "served_or_nonmetallic"
    direct_solar: bool = False
    solar_surface_material: Literal["bitumen_jute", "cr", "pvc", "pe", "other"] | None = None
    solar_absorption_coefficient: float | None = Field(default=None, ge=0, le=1)
    solar_absorption_source: str | None = None
    solar_irradiance_w_m2: float = Field(default=1000.0, gt=0, le=2000)
    duct: None = None

    @model_validator(mode="after")
    def solar_inputs(self):
        if not self.direct_solar:
            if any(value is not None for value in (
                self.solar_surface_material, self.solar_absorption_coefficient, self.solar_absorption_source
            )):
                raise FieldValueError("无遮阳工况不能附带日照吸收参数。", "solar_surface_material")
            return self
        if self.solar_surface_material is None:
            raise FieldValueError("直射日照必须选择 IEC 60287-2-1:2023 表4表面材料。", "solar_surface_material")
        if self.solar_surface_material == "other":
            if self.solar_absorption_coefficient is None or not self.solar_absorption_source:
                raise FieldValueError("其他表面须给出吸收系数及可追溯来源。", "solar_absorption_coefficient")
        elif self.solar_absorption_coefficient is not None or self.solar_absorption_source:
            raise FieldValueError("表4材料使用标准吸收系数，不接受覆盖值。", "solar_absorption_coefficient")
        return self

    @property
    def sigma(self) -> float:
        if not self.direct_solar:
            return 0.0
        if self.solar_surface_material == "other":
            return float(self.solar_absorption_coefficient)
        return SOLAR_ABSORPTION[self.solar_surface_material]


class AirRating(Strict):
    schema_version: Literal["cablesim.iec60287.air-rating/1"] = "cablesim.iec60287.air-rating/1"
    frequency_hz: float = Field(gt=0, le=1000)
    phase_voltage_v: float = Field(gt=0, le=500_000)
    max_conductor_temperature_c: float = Field(gt=0, le=250)
    ambient_temperature_c: float = Field(ge=-20, le=80)
    conductor: Conductor
    insulation: Insulation
    sheath: Sheath
    oversheath: Oversheath
    installation: AirInstallation
    bonding: Bonding
    solver: Solver
    source: str = Field(min_length=1)

    @model_validator(mode="after")
    def admissible(self):
        if self.ambient_temperature_c >= self.max_conductor_temperature_c:
            raise FieldValueError("空气环境温度必须低于导体允许最高温度。", "ambient_temperature_c")
        if self.sheath.geometry != "smooth_tube":
            raise FieldValueError("本空气敷设分支尚未验证皱纹护套的外径换算，明确拒算。", "sheath.geometry")
        return self


def prepare_air(document: dict, parameters: dict) -> AirRating:
    """Map a saved single-core cable and trefoil air scene into the strict IEC input."""
    if document.get("schema_version") != "cablesim.domain/1":
        raise FieldValueError("空气敷设必须使用 cablesim.domain/1 工程输入。", "input.schema_version")
    if parameters.get("operation", "both") not in ("both", "rating"):
        raise FieldValueError("空气敷设分支只提供稳态额定反求，不接受其他任务类型。", "parameters.operation")
    if parameters.get("rating_mode", "individual") not in ("individual", "both", "simultaneous"):
        raise FieldValueError("未知额定工况口径。", "parameters.rating_mode")
    if parameters.get("rating_mode", "individual") == "simultaneous":
        raise FieldValueError("本分支仅支持三根单芯电缆等负荷的单组额定，不提供多回路同时增载。", "parameters.rating_mode")
    circuits, sections, loads = document.get("circuits", []), document.get("sections", []), document.get("load_cases", [])
    cable_types = document.get("cable_types", [])
    if len(circuits) != 1 or len(sections) != 1 or len(loads) != 1 or len(cable_types) != 1:
        raise FieldValueError("空气敷设首发分支仅支持一个型号、一组三相电缆和一个稳态负荷。", "input")
    circuit, section, load, cable = circuits[0], sections[0], loads[0], cable_types[0]
    if section.get("kind") != "air":
        raise FieldValueError("空气热边界必须明确标记为 air，不能把地下工况当作空气敷设。", "input.sections.0.kind")
    if section.get("enclosures") or section.get("backfill") or section.get("soil_layers"):
        raise FieldValueError("空气自由敷设不接受管道、回填或土壤分层。", "input.sections.0")
    if cable.get("construction") != "single_core" or len(cable.get("cores", [])) != 1:
        raise FieldValueError("当前空气分支只覆盖单芯电缆；三芯成缆与其他芯数须使用各自已验证热路。", "input.cable_types.0")
    if circuit.get("system", {}).get("kind") != "ac_three_phase" or load.get("kind") != "steady" or load.get("profile"):
        raise FieldValueError("空气自由敷设当前仅支持三相交流稳态负荷。", "input.circuits.0.system")
    if {row.get("phase") for row in circuit.get("cables", [])} not in ({"A", "B", "C"}, {"L1", "L2", "L3"}):
        raise FieldValueError("需要完整且唯一的三相电缆。", "input.circuits.0.cables")
    if circuit.get("bonding", {}).get("kind") not in ("both_ends", "single_point"):
        raise FieldValueError("护套接地方式必须明确。", "input.circuits.0.bonding")
    if len(section.get("placements", [])) != 3:
        raise FieldValueError("必须恰好布置三根单芯电缆。", "input.sections.0.placements")
    points = section["placements"]
    if {point.get("cable") for point in points} != {row["id"] for row in circuit["cables"]}:
        raise FieldValueError("布置对象与回路三相不一致。", "input.sections.0.placements")
    cond = cable["cores"][0]["conductor"]
    if cond.get("form") not in ("stranded_round", "stranded_round_compacted") or cond.get("r20") is None:
        raise FieldValueError("需要有来源的圆绞合导体直径与 20 °C 直流电阻。", "input.cable_types.0.cores.0.conductor")
    layers = cable["cores"][0].get("layers", []) + cable.get("common_layers", [])
    roles = [layer.get("role") for layer in layers]
    if roles != ["conductor_screen", "insulation", "insulation_screen", "metallic_sheath", "oversheath"]:
        raise FieldValueError("当前空气分支要求导体屏蔽、绝缘、绝缘屏蔽、金属护套及外护层五层结构。", "input.cable_types.0")
    if layers[3].get("form") != "smooth":
        raise FieldValueError("当前空气分支只验证光滑管状金属护套。", "input.cable_types.0.common_layers")
    if circuit["bonding"]["kind"] not in ("both_ends", "single_point"):
        raise FieldValueError("护套接地方式缺失或未知。", "input.circuits.0.bonding")
    materials = {item["id"]: item for item in document.get("materials", [])}
    cm = materials.get(cond["material"])
    lm = [materials.get(layer["material"]) for layer in layers]
    if cm is None or any(item is None for item in lm):
        raise FieldValueError("电缆结构引用的材料资料不完整。", "input.materials")
    if any(item.get("thermal_resistivity") is None for item in lm):
        raise FieldValueError("空气敷设仍需要绝缘及护层材料的有来源热阻率。", "input.materials")
    if any(item.get("electrical_resistivity_20") is None for item in (lm[3],)):
        raise FieldValueError("金属护套缺少 20 °C 电阻率。", "input.materials")
    if cm.get("temperature_coefficient_20") is None or lm[3].get("temperature_coefficient_20") is None:
        raise FieldValueError("导体或护套缺少电阻温度系数。", "input.materials")
    diameter = cond["diameter"] + 2 * sum(layer["thickness"] for layer in layers)
    for i, left in enumerate(points):
        for right in points[i + 1:]:
            distance = ((left["x"] - right["x"]) ** 2 + (left["z"] - right["z"]) ** 2) ** .5
            if abs(distance - diameter) > max(1e-8, diameter * 1e-5):
                raise FieldValueError("IEC 表3 trefoil 布置要求三根电缆相切；当前间距不满足。", "input.sections.0.placements")
    parameters_required = ("ks", "kp", "eddy", "source", "wall_clearance_m")
    missing = [key for key in parameters_required if key not in parameters]
    if missing:
        raise FieldValueError("缺少电气参数或其来源：" + "、".join(missing), "parameters")
    if parameters["eddy"] not in ("ignored", "trefoil"):
        raise FieldValueError("护套涡流选项无效。", "parameters.eddy")
    air_temperature = section["medium"].get("air_temperature")
    if air_temperature is None:
        raise FieldValueError("空气敷设必须明确提供空气温度，不能复用地下工况的地表温度。", "input.sections.0.medium.air_temperature")
    ambient = air_temperature - 273.15
    installation = {
        "support": parameters.get("air_support", "ladder_cleats"),
        "surface_condition": "served_or_nonmetallic",
        "direct_solar": bool(parameters.get("direct_solar", False)),
        "solar_surface_material": parameters.get("solar_surface_material"),
        "solar_absorption_coefficient": parameters.get("solar_absorption_coefficient"),
        "solar_absorption_source": parameters.get("solar_absorption_source"),
        "solar_irradiance_w_m2": parameters.get("solar_irradiance_w_m2", 1000.0),
        "wall_clearance_m": parameters.get("wall_clearance_m"),
    }
    solver = parameters.get("solver") or {"initial_sheath_temperature_c": ambient + 5.0}
    return AirRating.model_validate({
        "frequency_hz": circuit["system"]["frequency"],
        "phase_voltage_v": cable["rating"]["u0"],
        "max_conductor_temperature_c": cable["rating"]["max_conductor_temperature"]["normal"] - 273.15,
        "ambient_temperature_c": ambient,
        "conductor": {"diameter_m": cond["diameter"], "r20_ohm_m": cond["r20"],
                      "alpha20_per_k": cm["temperature_coefficient_20"], "ks": parameters["ks"], "kp": parameters["kp"]},
        "insulation": {"inner_screen_thickness_m": layers[0]["thickness"], "thickness_m": layers[1]["thickness"],
                       "outer_screen_thickness_m": layers[2]["thickness"],
                       "relative_permittivity": lm[1]["relative_permittivity"], "tan_delta": lm[1]["loss_tangent"],
                       "inner_screen_rho_k_m_w": lm[0]["thermal_resistivity"], "rho_k_m_w": lm[1]["thermal_resistivity"],
                       "outer_screen_rho_k_m_w": lm[2]["thermal_resistivity"]},
        "sheath": {"thickness_m": layers[3]["thickness"], "resistivity20_ohm_m": lm[3]["electrical_resistivity_20"],
                   "alpha20_per_k": lm[3]["temperature_coefficient_20"]},
        "oversheath": {"thickness_m": layers[4]["thickness"], "rho_k_m_w": lm[4]["thermal_resistivity"]},
        "installation": installation,
        "bonding": {"scheme": circuit["bonding"]["kind"], "eddy": parameters["eddy"]},
        "solver": solver,
        "source": parameters["source"],
    })


def _coefficients(rating: AirRating, diameter_m: float):
    if diameter_m > 0.15:
        raise RatingRefused("AIR_DIAMETER_OUT_OF_RANGE", "IEC 60287-2-1:2023 表3 非连续支架/梯架/夹具分支要求外径不大于 0.15 m。")
    if rating.installation.wall_clearance_m < 0.5 * diameter_m:
        raise RatingRefused("AIR_WALL_CLEARANCE_TOO_SMALL", "IEC 60287-2-1:2023 表3 条件3要求梯架/夹具与墙面净距不小于 0.5 D*e。")
    return 0.96, 1.25, 0.20, "IEC 60287-2-1:2023 Table 3, installation 3"


def _solve_at_limit(rating: AirRating, conductor_limit_c: float):
    r = rating.model_copy(update={"max_conductor_temperature_c": conductor_limit_c})
    g, e = geometry(r), None
    e = electrical(r, g)
    T1, T3 = t1(r, g), t3(r, g)
    De = g.overall_m
    Z, E, Cg, table_row = _coefficients(r, De)
    h_factor = 1.0  # served/non-metallic outer surface: IEC black-surface basis
    h = (Z / (De ** Cg) + E) * h_factor
    if not isfinite(h) or h <= 0:
        raise RatingRefused("AIR_HEAT_TRANSFER_INVALID", "IEC 自由空气散热系数不是正有限值。")
    Wd = e.dielectric_loss_w_m
    delta = conductor_limit_c - r.ambient_temperature_c
    theta_quarter = 2.0
    sheath_temperature = r.solver.initial_sheath_temperature_c
    previous_current = None
    history = []
    converged = False
    for iteration in range(1, r.solver.max_iterations + 1):
        loss = sheath_loss(r, g, e, sheath_temperature)
        lam = loss.total
        solar = 0.0
        if r.installation.direct_solar:
            solar = r.installation.sigma * De * r.installation.solar_irradiance_w_m2 * (
                T1 + T3 * (1 + lam)
            ) / (1 + lam)
        delta_d = Wd / (1 + lam)
        K_A = (pi * De * h / (1 + lam)) * (T1 + T3 * (1 + lam))
        next_quarter = ((delta + delta_d + solar) / (1 + K_A * theta_quarter)) ** 0.25
        if not isfinite(next_quarter) or next_quarter <= 0:
            raise RatingRefused("AIR_SURFACE_ITERATION_INVALID", "IEC 空气表面温升迭代出现非有限值或非正值。")
        T4 = 1 / (pi * De * h * next_quarter)
        numerator = delta - Wd * (0.5 * T1 + T3 + T4) - solar
        denominator = e.r_ac_max_ohm_m * T1 + e.r_ac_max_ohm_m * (1 + lam) * (T3 + T4)
        if numerator <= 0 or denominator <= 0:
            raise RatingRefused("NO_POSITIVE_AIR_RATING", "介质损耗或日照热输入已耗尽温升裕度，不存在正空气载流量。")
        current = sqrt(numerator / denominator)
        wc = e.r_ac_max_ohm_m * current ** 2
        ws = lam * wc
        total = wc + ws + Wd
        surface_rise = next_quarter ** 4
        next_sheath = r.ambient_temperature_c + surface_rise + total * T3
        history.append({
            "iteration": iteration, "sheath_temperature_c": sheath_temperature,
            "surface_temperature_rise_k": surface_rise, "surface_temperature_quarter_k": next_quarter,
            "h_w_m2_k54": h, "t4_air_k_m_w": T4, "lambda1": lam,
            "dielectric_loss_w_m": Wd, "solar_temperature_rise_k": solar,
            "conductor_loss_w_m": wc, "sheath_loss_w_m": ws, "current_a": current,
        })
        if previous_current is not None and abs(next_quarter - theta_quarter) <= 0.001 and abs(current - previous_current) <= r.solver.current_tolerance_a and abs(next_sheath - sheath_temperature) <= 0.01:
            converged = True
            theta_quarter = next_quarter
            sheath_temperature = next_sheath
            break
        previous_current, sheath_temperature, theta_quarter = current, next_sheath, next_quarter
    if not converged:
        raise RatingRefused("AIR_NOT_CONVERGED", f"{r.solver.max_iterations} 次迭代内空气热边界未收敛。")
    last = history[-1]
    return {
        "ampacity_a": last["current_a"], "conductor_limit_c": conductor_limit_c,
        "ambient_temperature_c": r.ambient_temperature_c, "surface_temperature_c": r.ambient_temperature_c + last["surface_temperature_rise_k"],
        "sheath_temperature_c": sheath_temperature, "t1_k_m_w": T1, "t3_k_m_w": T3,
        "t4_air_k_m_w": last["t4_air_k_m_w"], "ac_resistance_ohm_m": e.r_ac_max_ohm_m,
        "dc_resistance_ohm_m": e.r_dc_max_ohm_m, "capacitance_f_m": e.capacitance_f_m,
        "dielectric_loss_w_m": Wd, "conductor_loss_w_m": last["conductor_loss_w_m"],
        "sheath_loss_w_m": last["sheath_loss_w_m"], "total_loss_w_m": last["conductor_loss_w_m"] + last["sheath_loss_w_m"] + Wd,
        "lambda1": last["lambda1"], "heat_transfer_coefficient": h,
        "diameter_m": De, "z": Z, "e": E, "cg": Cg, "table_row": table_row,
        "solar_temperature_rise_k": last["solar_temperature_rise_k"],
        "iterations": len(history), "history": history,
    }


AIR_METHOD_VERSION = "1.0.1"


def calculate(rating: AirRating, load_current_a: float | None = None):
    rating = AirRating.model_validate(rating.model_dump(mode="python"))
    if load_current_a is not None and (not isfinite(load_current_a) or load_current_a < 0):
        raise FieldValueError("保存负荷电流须为非负有限值。", "load_current_a")
    # Geometry and electrical checks run before the expensive fixed-point iteration.
    g = geometry(rating)
    _, _, _, table_row = _coefficients(rating, g.overall_m)
    rated = _solve_at_limit(rating, rating.max_conductor_temperature_c)
    operating = None
    if load_current_a is not None:
        if load_current_a <= 0:
            operating = {"status": "no_load", "current_a": load_current_a,
                         "conductor_temperature_c": None, "temperature_margin_k": None,
                         "note": "零负荷仍可能存在介质损耗；本分支不把导体温度误报为环境温度。"}
        elif load_current_a > rated["ampacity_a"]:
            operating = {"status": "above_limit", "current_a": load_current_a,
                         "conductor_temperature_c": None, "temperature_margin_k": None}
        else:
            # The forward rating grows with the permitted conductor temperature.
            # Ambient alone leaves no capacity for positive losses, whereas the rated
            # temperature is already known to carry the requested load. Preserve
            # those bounds, and report the slightly conservative upper temperature.
            low, high = rating.ambient_temperature_c, rating.max_conductor_temperature_c
            low_current, high_current = 0.0, rated["ampacity_a"]
            for _ in range(60):
                if high - low <= 0.01:
                    break
                mid = (low + high) / 2
                try:
                    available_current = _solve_at_limit(rating, mid)["ampacity_a"]
                except RatingRefused as error:
                    if error.code != "NO_POSITIVE_AIR_RATING":
                        raise
                    # Solar and dielectric heat alone can exhaust the margin at a
                    # low trial temperature. It is a lower bound, not an upper one.
                    available_current = 0.0
                tolerance = rating.solver.current_tolerance_a
                if (not isfinite(available_current) or available_current < 0
                        or available_current < low_current - tolerance
                        or available_current > high_current + tolerance):
                    raise RatingRefused("AIR_OPERATING_NOT_BRACKETED", "空气敷设温升反算未能保持有效的载流量区间。")
                if available_current < load_current_a:
                    low, low_current = mid, available_current
                else:
                    high, high_current = mid, available_current
            if high - low > 0.01 or not low_current < load_current_a <= high_current:
                raise RatingRefused("AIR_OPERATING_NOT_BRACKETED", "空气敷设温升反算未能保持有效的载流量区间。")
            operating = {"status": "within_limit", "current_a": load_current_a,
                         "conductor_temperature_c": high,
                         "temperature_margin_k": rating.max_conductor_temperature_c - high}
    return {
        "schema": "cablesim.iec60287.air-rating-result/1",
        "method": "IEC 60287-1-1:2023 + IEC 60287-2-1:2023 §4.2.1",
        "method_version": AIR_METHOD_VERSION,
        "rating": rated,
        "operating": operating,
        "installation": rating.installation.model_dump(mode="json"),
        "limitations": [
            "仅三根等负荷单芯电缆接触品字形排列；支持 IEC 表3 条件3非连续梯架/夹具，墙面净距不小于0.5D*e。",
            "不覆盖连续托架、平排/垂直排列、桥架多层、封闭沟道、强迫通风、风速影响或相邻热源。",
            "不覆盖铠装、皱纹护套、三芯成缆、多芯电缆、非等负荷及不相切布置。",
            "日照项按 IEC 60287-2-1:2023 §4.2.1.2 和表4的吸收系数处理；仅支持输入已声明的表面材料和辐照度。",
            "结果是稳态 100% 负荷率载流量，不替代 IEC 60853 周期/应急额定或 IEC 60949 短路热稳定校核。",
        ],
        "source": rating.source,
        "engineering_approval": False,
        "benchmark_basis": table_row,
    }
