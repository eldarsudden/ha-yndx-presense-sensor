"""Offline checks for the official custom panel registration lifecycle."""

from pathlib import Path
from runpy import run_path
import sys
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

MODULE = Path(__file__).resolve().parents[1] / "custom_components" / "yndx_presence" / "panel.py"


class PanelRegistrationTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        frontend = types.ModuleType("homeassistant.components.frontend")
        panel_custom = types.ModuleType("homeassistant.components.panel_custom")
        core = types.ModuleType("homeassistant.core")
        core.HomeAssistant = object
        self.register = panel_custom.async_register_panel = AsyncMock()
        self.remove = frontend.async_remove_panel = Mock()
        with patch.dict(sys.modules, {
            "homeassistant": types.ModuleType("homeassistant"),
            "homeassistant.components": types.ModuleType("homeassistant.components"),
            frontend.__name__: frontend, panel_custom.__name__: panel_custom, core.__name__: core,
        }):
            self.module = run_path(str(MODULE))
        self.hass = types.SimpleNamespace(data={})
        self.url = "/yndx_presence/yndx-presence-card.js?v=1.0.6"

    async def test_registration_is_admin_only_and_idempotent(self):
        await self.module["async_setup_panel"](self.hass, self.url)
        await self.module["async_setup_panel"](self.hass, self.url)
        self.register.assert_awaited_once_with(
            self.hass,
            frontend_url_path="yndx-presence-sensor",
            webcomponent_name="yndx-presence-panel",
            sidebar_title="Yandex Presense Sensor",
            sidebar_icon="mdi:radar",
            module_url=self.url,
            require_admin=True,
            config_panel_domain="yndx_presence",
        )
        self.module["remove_panel"](self.hass)
        self.module["remove_panel"](self.hass)
        self.remove.assert_called_once_with(self.hass, "yndx-presence-sensor")
        await self.module["async_setup_panel"](self.hass, self.url)
        self.assertEqual(self.register.await_count, 2)

    async def test_conflict_does_not_remove_other_panel(self):
        self.register.side_effect = ValueError("Panel already registered")
        with self.assertLogs(level="WARNING"):
            await self.module["async_setup_panel"](self.hass, self.url)
        self.module["remove_panel"](self.hass)
        self.remove.assert_not_called()
