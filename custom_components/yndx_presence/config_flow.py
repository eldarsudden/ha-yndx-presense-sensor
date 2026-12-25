"""Set up the YNDX-00525 integration on an existing Matter controller."""

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from . import DOMAIN


class YndxPresenceConfigFlow(ConfigFlow, domain=DOMAIN):
    """Create one entry for the Matter controller."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if not self.hass.config_entries.async_loaded_entries("matter"):
            return self.async_abort(reason="matter_not_loaded")
        if user_input is not None:
            return self.async_create_entry(title="Yandex Presense Sensor", data={})
        return self.async_show_form(step_id="user")
