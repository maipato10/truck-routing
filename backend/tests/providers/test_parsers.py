from __future__ import annotations

import httpx
import pytest
import respx

from domain.geo import LatLon, encode_polyline
from providers.base import ProviderError, ProviderErrorKind, TruckProfile
from providers.open_meteo import OpenMeteoWeather, parse_location
from providers.osrm import TRUCK_MAX_SPEED_MPS, parse_route
from providers.photon import PhotonGeocoder
from providers.valhalla import ValhallaRouting, parse_trip


def test_open_meteo_sums_rain_and_showers_and_keeps_nulls() -> None:
    s = parse_location(
        {
            "hourly": {
                "time": [1767225600, 1767229200],
                "wind_speed_10m": [10.0, None],
                "wind_gusts_10m": [15.0, 20.0],
                "rain": [0.1, None],
                "showers": [0.05, None],
                "snowfall": [0.0, 0.2],
            }
        }
    )
    assert s is not None
    assert s.start.isoformat() == "2026-01-01T00:00:00+00:00"
    assert s.rain_in_hr[0] == pytest.approx(0.15)
    assert s.rain_in_hr[1] is None  # both missing stays missing, never 0
    assert s.wind_mph[1] is None


def test_open_meteo_empty_location_is_none() -> None:
    assert parse_location({}) is None


@respx.mock
def test_open_meteo_rate_limit_maps_to_provider_error() -> None:
    respx.get("https://api.open-meteo.com/v1/forecast").mock(
        return_value=httpx.Response(429, json={"reason": "limit"})
    )
    with pytest.raises(ProviderError) as e:
        OpenMeteoWeather("https://api.open-meteo.com").hourly([LatLon(40, -100)])
    assert e.value.kind is ProviderErrorKind.RATE_LIMITED


@respx.mock
def test_open_meteo_requests_us_units_in_utc() -> None:
    route = respx.get("https://api.open-meteo.com/v1/forecast").mock(
        return_value=httpx.Response(
            200, json=[{"hourly": {"time": [0]}}, {"hourly": {"time": [0]}}]
        )
    )
    OpenMeteoWeather("https://api.open-meteo.com").hourly([LatLon(40, -100), LatLon(41, -101)])
    q = route.calls.last.request.url.params
    assert q["wind_speed_unit"] == "mph"
    assert q["precipitation_unit"] == "inch"
    assert q["timezone"] == "GMT"
    assert q["latitude"] == "40.0000,41.0000"


def _valhalla_trip() -> dict[str, object]:
    pts = [LatLon(40, -100), LatLon(40, -99.99), LatLon(40, -99.98), LatLon(40, -99.97)]
    return {
        "legs": [
            {
                "shape": encode_polyline(pts, 6),
                "maneuvers": [
                    {
                        "begin_shape_index": 0,
                        "end_shape_index": 2,
                        "time": 100,
                        "length": 1.7,
                        "street_names": ["I 80 West"],
                    },
                    {"begin_shape_index": 2, "end_shape_index": 3, "time": 20, "length": 0.85},
                ],
            }
        ],
        "summary": {"length": 2.56, "time": 120},
    }


def test_valhalla_parse_distributes_maneuver_time() -> None:
    r = parse_trip(_valhalla_trip())
    assert len(r.points) == 4
    assert r.segment_durations_s == pytest.approx([50, 50, 20], rel=1e-3)
    assert r.major_roads == ("I 80 West",)


@respx.mock
def test_valhalla_no_path_is_no_route() -> None:
    respx.post("https://v.example/route").mock(
        return_value=httpx.Response(400, json={"error": "No path could be found for input"})
    )
    with pytest.raises(ProviderError) as e:
        ValhallaRouting("https://v.example").routes(
            LatLon(40, -100), LatLon(41, -100), TruckProfile(60_000)
        )
    assert e.value.kind is ProviderErrorKind.NO_ROUTE


@respx.mock
def test_valhalla_sends_truck_weight_in_metric_tons() -> None:
    route = respx.post("https://v.example/route").mock(
        return_value=httpx.Response(200, json={"trip": _valhalla_trip()})
    )
    ValhallaRouting("https://v.example").routes(
        LatLon(40, -100), LatLon(41, -100), TruckProfile(80_000), alternatives=2
    )
    sent = route.calls.last.request.read().decode()
    assert '"weight":36.3' in sent.replace(" ", "")
    assert '"alternates":2' in sent.replace(" ", "")


def test_osrm_caps_car_speed_to_truck_speed() -> None:
    pts = [LatLon(40, -100), LatLon(40, -99.9)]
    r = parse_route(
        {
            "geometry": encode_polyline(pts, 6),
            "distance": 8500,
            "legs": [{"annotation": {"duration": [60], "distance": [8500]}, "steps": []}],
        }
    )
    assert r.segment_durations_s[0] == pytest.approx(8500 / TRUCK_MAX_SPEED_MPS)


def _photon_feature(name: str, state: str, country: str = "US", **props: str) -> dict[str, object]:
    return {
        "geometry": {"coordinates": [-96.8, 32.78]},
        "properties": {"name": name, "state": state, "countrycode": country, **props},
    }


@respx.mock
def test_photon_partial_word_searches_us_cities_and_drops_other_countries() -> None:
    route = respx.get("https://photon.test/api/").mock(
        return_value=httpx.Response(
            200,
            json={
                "features": [
                    _photon_feature("Dallas", "Texas"),
                    _photon_feature("Dalles", "Ontario", country="CA"),
                    _photon_feature("Dallas", "Texas"),  # same place, another OSM object
                ]
            },
        )
    )
    places = PhotonGeocoder("https://photon.test").search("Dall", limit=5)
    assert [p.label for p in places] == ["Dallas, Texas"]
    params = route.calls.last.request.url.params
    assert params.get_list("layer") == ["city"]
    assert params["bbox"] == "-170,18,-66,72"


@respx.mock
def test_photon_text_with_a_number_also_searches_addresses() -> None:
    route = respx.get("https://photon.test/api/").mock(
        return_value=httpx.Response(
            200,
            json={
                "features": [
                    _photon_feature(
                        "", "Texas", housenumber="1600", street="Main Street", city="Dallas"
                    )
                ]
            },
        )
    )
    places = PhotonGeocoder("https://photon.test").search("1600 Main St Dallas")
    assert [p.label for p in places] == ["1600 Main Street, Dallas, Texas"]
    assert route.calls.last.request.url.params.get_list("layer") == ["house", "street", "city"]


@respx.mock
def test_photon_falls_back_to_every_layer_when_no_city_matches() -> None:
    route = respx.get("https://photon.test/api/").mock(
        side_effect=[
            httpx.Response(200, json={"features": []}),
            httpx.Response(
                200, json={"features": [_photon_feature("Port of Long Beach", "California")]}
            ),
        ]
    )
    places = PhotonGeocoder("https://photon.test").search("Port of Long Beach")
    assert [p.label for p in places] == ["Port of Long Beach, California"]
    assert route.call_count == 2
    assert route.calls.last.request.url.params.get_list("layer") == []
