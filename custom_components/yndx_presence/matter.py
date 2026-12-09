"""Resolve the current Matter connection and available Yandex radar."""

from homeassistant.components.matter.helpers import get_matter

from .protocol import is_yndx_00525


def available_radar(hass, serial):
    """Resolve the current Matter client and node, including after reconnects."""
    if not hass.config_entries.async_loaded_entries("matter"):
        return None
    client = get_matter(hass).matter_client
    for node in client.get_nodes():
        attributes = node.node_data.attributes
        if node.available and attributes.get("0/40/15") == serial and is_yndx_00525(attributes):
            return client, node
    return None
