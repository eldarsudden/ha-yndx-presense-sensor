"""Register the integration's optional frontend management panel."""

import logging

from homeassistant.components.frontend import async_remove_panel
from homeassistant.components.panel_custom import async_register_panel
from homeassistant.core import HomeAssistant

PANEL_PATH = "yndx-presence-sensor"
PANEL_COMPONENT = "yndx-presence-panel"
_REGISTERED = "yndx_presence_panel_registered"
_LOGGER = logging.getLogger(__name__)


async def async_setup_panel(hass: HomeAssistant, module_url: str) -> None:
    """Expose the radar panel without changing a dashboard or device registry."""
    if hass.data.get(_REGISTERED):
        return
    try:
        await async_register_panel(
            hass,
            frontend_url_path=PANEL_PATH,
            webcomponent_name=PANEL_COMPONENT,
            sidebar_title="Yandex Presense Sensor",
            sidebar_icon="mdi:radar",
            module_url=module_url,
            require_admin=True,
            config_panel_domain="yndx_presence",
        )
    except ValueError:
        # A conflicting custom panel must not break the existing integration.
        _LOGGER.warning("Unable to register the Yandex radar panel", exc_info=True)
        return
    hass.data[_REGISTERED] = True


def remove_panel(hass: HomeAssistant) -> None:
    """Do not remove another integration's panel if registration failed."""
    if hass.data.pop(_REGISTERED, False):
        async_remove_panel(hass, PANEL_PATH)
