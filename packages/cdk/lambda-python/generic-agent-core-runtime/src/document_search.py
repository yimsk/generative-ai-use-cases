"""Document search of Agent Builder agents (#1870).

The agent searches the Knowledge Base only when it decides to, through a tool.
The search runs in GenU's Lambda function (published in the runtime config),
which verifies the caller's id token and applies the same filters as the RAG
chat, so an agent finds only the documents its user may see. The runtime has
no permission to retrieve from the Knowledge Base itself.

With additional knowledge bases (ragKnowledgeBaseAdditional) an agent may
search those its creator picked. With more than one, the tool takes the keys
of the knowledge bases to search, limited to those.
"""

import copy
import json
import logging
from typing import Any

import boto3
from strands import tool

logger = logging.getLogger(__name__)

MAX_RESULTS = 10

DEFAULT_KNOWLEDGE_BASE_KEY = "default"
DEFAULT_KNOWLEDGE_BASE = {
    "key": DEFAULT_KNOWLEDGE_BASE_KEY,
    "label": "Default",
    "description": "The default knowledge base of this deployment",
}


def _region_of(function_arn: str) -> str:
    # arn:aws:lambda:<region>:<account>:function:<name>
    return function_arn.split(":")[3]


def _with_citation(result: dict) -> dict:
    """The passage with a Markdown link to cite it by. Models cite more
    reliably when they can copy a link than when they have to build one."""
    url = result.get("url")
    if not url:
        return result
    title = str(result.get("title") or "document").replace("[", "(").replace("]", ")")
    return {**result, "cite_as": f"[{title}]({url})"}


def allowed_knowledge_bases(requested: Any, additional: Any) -> list[dict]:
    """The knowledge bases an agent may search: those it asks for that the
    deployment has (the default one and the additional ones in the runtime
    config). Without any, the default one."""
    available = [DEFAULT_KNOWLEDGE_BASE] + [kb for kb in (additional if isinstance(additional, list) else []) if isinstance(kb, dict) and isinstance(kb.get("key"), str)]
    keys = requested if isinstance(requested, list) else [DEFAULT_KNOWLEDGE_BASE_KEY]
    allowed = [kb for kb in available if kb["key"] in keys]
    return allowed or [DEFAULT_KNOWLEDGE_BASE]


def _describe(knowledge_bases: list[dict]) -> str:
    return "\n".join(f"- {kb['key']}: {kb.get('label', '')} — {kb.get('description', '')}" for kb in knowledge_bases)


def make_document_search_tool(function_arn: str, id_token: str, knowledge_bases: list[dict] | None = None, client: Any = None):
    """The search_documents tool, searching as the user of ``id_token`` in
    ``knowledge_bases`` (the default one when not given)."""
    lambda_client = client or boto3.client("lambda", region_name=_region_of(function_arn))
    knowledge_bases = knowledge_bases or [DEFAULT_KNOWLEDGE_BASE]
    allowed_keys = [kb["key"] for kb in knowledge_bases]

    def run_search(query: str, max_results: int, keys: list[str] | None) -> str:
        payload = {
            "idToken": id_token,
            "query": query,
            "numberOfResults": min(max(int(max_results), 1), MAX_RESULTS),
        }
        # Only the default knowledge base is what the function searches without keys
        if keys != [DEFAULT_KNOWLEDGE_BASE_KEY]:
            payload["knowledgeBaseKeys"] = keys
        try:
            response = lambda_client.invoke(FunctionName=function_arn, Payload=json.dumps(payload).encode())
            body = json.loads(response["Payload"].read() or b"{}")
        except Exception as e:
            logger.warning(f"Document search failed: {e}")
            return f"Document search failed: {e}"
        if response.get("FunctionError") or not isinstance(body, dict):
            logger.warning(f"Document search failed: {body}")
            return "Document search failed"
        if "error" in body:
            return f"Document search failed: {body['error']}"
        results = [_with_citation(result) for result in body.get("results", []) if isinstance(result, dict)]
        logger.info(f"Document search returned {len(results)} passages")
        return json.dumps(results, ensure_ascii=False)

    if len(knowledge_bases) == 1:

        @tool
        def search_documents(query: str, max_results: int = 5) -> str:
            """Search the organization's documents (the Knowledge Base of this GenU).

            Use this when an answer may depend on internal documents such as
            manuals, rules or reports. Search with the key words of the question,
            and search again with other words if the results do not answer it.
            Cite each document you use by copying its cite_as, a Markdown link,
            as it is.

            Args:
                query: What to search for
                max_results: Number of passages, from 1 to 10

            Returns:
                A JSON array of passages with title, url, cite_as and text
            """
            return run_search(query, max_results, allowed_keys)

        return search_documents

    @tool
    def search_documents(query: str, max_results: int = 5, knowledge_bases: list[str] | None = None) -> str:
        """Search the organization's documents in its knowledge bases.

        Args:
            query: What to search for
            max_results: Number of passages, from 1 to 10
            knowledge_bases: Keys of the knowledge bases to search

        Returns:
            A JSON array of passages with title, url, cite_as, text and knowledgeBase
        """
        keys = [key for key in (knowledge_bases or allowed_keys) if key in allowed_keys] or allowed_keys
        return run_search(query, max_results, keys)

    # The model is told which knowledge bases there are and may name only those
    spec = copy.deepcopy(search_documents.tool_spec)
    spec["description"] = (
        "Search the organization's documents in its knowledge bases.\n\n"
        "Use this when an answer may depend on internal documents such as manuals, rules or reports. "
        "Search with the key words of the question, and search again with other words if the results do not answer it. "
        "Pick the knowledge bases whose description fits the question; without knowledge_bases, all of them are searched. "
        "Cite each document you use by copying its cite_as, a Markdown link, as it is.\n\n"
        f"Knowledge bases (key: label — description):\n{_describe(knowledge_bases)}"
    )
    properties = spec["inputSchema"]["json"].setdefault("properties", {})
    properties["knowledge_bases"] = {
        "type": "array",
        "items": {"type": "string", "enum": allowed_keys},
        "description": "Keys of the knowledge bases to search. Omit to search all of them.",
    }
    search_documents.tool_spec = spec
    return search_documents
