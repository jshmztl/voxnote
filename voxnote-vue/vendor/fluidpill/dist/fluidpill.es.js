import { Comment as e, Fragment as t, Teleport as n, Transition as r, TransitionGroup as i, computed as a, createBlock as o, createCommentVNode as s, createElementBlock as c, createElementVNode as l, createSlots as u, createTextVNode as d, createVNode as f, defineComponent as p, getCurrentInstance as m, inject as h, mergeModels as g, nextTick as _, normalizeClass as v, normalizeStyle as y, onBeforeUnmount as b, onMounted as x, onUnmounted as S, openBlock as C, provide as w, reactive as T, ref as E, renderList as D, renderSlot as O, resolveComponent as k, resolveDynamicComponent as A, toDisplayString as j, unref as M, useAttrs as N, useId as P, useModel as F, useSlots as I, vModelText as L, vShow as R, watch as z, watchEffect as B, withCtx as V, withDirectives as H, withKeys as U, withModifiers as W } from "vue";
//#region src/components/fp/FpAccordion.vue?vue&type=script&setup=true&lang.ts
var G = { class: "fp-accordion" }, K = [
	"id",
	"aria-expanded",
	"aria-controls",
	"disabled",
	"onClick"
], ee = ["id", "aria-labelledby"], q = { class: "fp-accordion__inner" }, J = /*@__PURE__*/ p({
	__name: "FpAccordion",
	props: {
		items: { default: () => [] },
		modelValue: { default: 0 },
		accordion: {
			type: Boolean,
			default: !0
		}
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: n }) {
		let r = e, i = n, a = P();
		function o(e) {
			return r.accordion ? r.modelValue === e : Array.isArray(r.modelValue) && r.modelValue.includes(e);
		}
		function s(e) {
			if (!r.items[e]?.disabled) {
				if (r.accordion) {
					let t = r.modelValue === e ? null : e;
					i("update:modelValue", t), i("change", t);
				} else {
					let t = Array.isArray(r.modelValue) ? [...r.modelValue] : [], n = t.indexOf(e);
					n === -1 ? t.push(e) : t.splice(n, 1), i("update:modelValue", t), i("change", t);
				}
			}
		}
		return (n, r) => (C(), c("div", G, [(C(!0), c(t, null, D(e.items, (e, t) => (C(), c("div", {
			key: t,
			class: v(["fp-accordion__item", { "fp-accordion__item--disabled": e.disabled }])
		}, [l("button", {
			id: `${M(a)}-h${t}`,
			type: "button",
			class: "fp-accordion__header",
			"aria-expanded": o(t),
			"aria-controls": `${M(a)}-b${t}`,
			disabled: e.disabled,
			onClick: (e) => s(t)
		}, [l("span", null, [O(n.$slots, "title", {
			item: e,
			index: t
		}, () => [d(j(e.title), 1)], !0)]), l("span", { class: v(["fp-accordion__arrow", { open: o(t) }]) }, "▼", 2)], 8, K), l("div", {
			id: `${M(a)}-b${t}`,
			class: v(["fp-accordion__body", { open: o(t) }]),
			role: "region",
			"aria-labelledby": `${M(a)}-h${t}`
		}, [l("div", q, [O(n.$slots, `panel-${t}`, { item: e }, () => [d(j(e.content), 1)], !0)])], 10, ee)], 2))), 128))]));
	}
}), Y = (e, t) => {
	let n = e.__vccOpts || e;
	for (let [e, r] of t) n[e] = r;
	return n;
}, te = /*#__PURE__*/ Y(J, [["__scopeId", "data-v-93dc93a1"]]), X = {
	key: 0,
	class: "fp-alert__icon",
	"aria-hidden": "true"
}, ne = { class: "fp-alert__content" }, Z = {
	key: 0,
	class: "fp-alert__title"
}, re = { class: "fp-alert__description" }, ie = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpAlert",
	props: {
		tone: { default: "info" },
		type: { default: void 0 },
		title: { default: "" },
		closable: {
			type: Boolean,
			default: !1
		},
		showIcon: {
			type: Boolean,
			default: !0
		},
		effect: { default: "light" },
		center: {
			type: Boolean,
			default: !1
		}
	},
	emits: ["close"],
	setup(e, { emit: t }) {
		let n = e, i = t, u = E(!0), f = I(), p = {
			info: "info",
			success: "success",
			warning: "warning",
			error: "danger"
		}, m = a(() => n.type ? p[n.type] : n.tone), h = {
			info: "ℹ",
			success: "✓",
			warning: "⚠",
			danger: "✕"
		}, g = a(() => !!(f.title || n.title));
		function _() {
			u.value = !1, i("close");
		}
		return (t, n) => (C(), o(r, { name: "fp-alert-fade" }, {
			default: V(() => [u.value ? (C(), c("div", {
				key: 0,
				class: v(["fp-alert", [`fp-alert--${m.value}`, {
					"fp-alert--dark": e.effect === "dark",
					"fp-alert--center": e.center
				}]]),
				role: "alert"
			}, [
				e.showIcon ? (C(), c("span", X, j(h[m.value]), 1)) : s("", !0),
				l("div", ne, [g.value ? (C(), c("div", Z, [O(t.$slots, "title", {}, () => [d(j(e.title), 1)], !0)])) : s("", !0), l("div", re, [O(t.$slots, "description", {}, () => [O(t.$slots, "default", {}, void 0, !0)], !0)])]),
				e.closable ? (C(), c("button", {
					key: 1,
					type: "button",
					class: "fp-alert__close",
					"aria-label": "关闭",
					onClick: _
				}, " × ")) : s("", !0)
			], 2)) : s("", !0)]),
			_: 3
		}));
	}
}), [["__scopeId", "data-v-2915a560"]]), ae = ["href", "onClick"], oe = {
	key: 0,
	class: "fp-anchor__dot",
	"aria-hidden": "true"
}, se = { class: "fp-anchor__text" }, ce = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpAnchor",
	props: {
		links: {},
		offset: { default: 0 },
		target: { default: null },
		affix: {
			type: Boolean,
			default: !1
		},
		bounds: { default: 5 },
		type: { default: "line" },
		direction: { default: "vertical" }
	},
	emits: ["change"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E(""), u = a(() => [
			"fp-anchor",
			`fp-anchor--${r.direction}`,
			`fp-anchor--${r.type}`,
			{ "fp-anchor--affix": r.affix }
		]);
		function d() {
			return r.target === void 0 || r.target === null ? window : typeof r.target == "string" ? document.querySelector(r.target) || window : r.target;
		}
		function f(e, t) {
			if (t === window) return e.getBoundingClientRect().top + window.scrollY;
			let n = t, r = 0, i = e;
			for (; i && i !== n;) r += i.offsetTop, i = i.offsetParent;
			return r;
		}
		function p(e) {
			return e === window ? window.scrollY || 0 : e.scrollTop || 0;
		}
		function m(e) {
			let t = document.querySelector(e);
			if (!t) return;
			let n = d(), a = f(t, n) - r.offset;
			try {
				n === window ? window.scrollTo({
					top: a,
					behavior: "smooth"
				}) : n.scrollTo({
					top: a,
					behavior: "smooth"
				});
			} catch {}
			o.value = e, i("change", e);
		}
		function h() {
			let e = d(), t = p(e) + r.offset + r.bounds, n = "";
			for (let i of r.links) {
				let r = document.querySelector(i.href);
				r && f(r, e) <= t && (n = i.href);
			}
			n && n !== o.value && (o.value = n, i("change", n));
		}
		let g = typeof window < "u" ? window : null;
		return x(() => {
			g = d(), g.addEventListener("scroll", h, { passive: !0 }), h();
		}), b(() => {
			g.removeEventListener("scroll", h);
		}), (n, r) => (C(), c("nav", {
			class: v(["fp-anchor", u.value]),
			"aria-label": "锚点导航"
		}, [(C(!0), c(t, null, D(e.links, (t) => (C(), c("a", {
			key: t.href,
			class: v(["fp-anchor__link", { "fp-anchor__link--active": o.value === t.href }]),
			href: t.href,
			onClick: W((e) => m(t.href), ["prevent"])
		}, [e.type === "dot" ? (C(), c("span", oe)) : s("", !0), l("span", se, j(t.title), 1)], 10, ae))), 128))], 2));
	}
}), [["__scopeId", "data-v-7e4a7385"]]), le = { class: "fp-aurora__content" }, ue = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpAurora",
	props: { blur: { default: 48 } },
	setup(e) {
		return (t, n) => (C(), c("div", {
			class: "fp-aurora",
			style: y({ "--fp-aurora-blur": `${e.blur}px` })
		}, [n[0] ||= l("div", {
			class: "fp-aurora__layer",
			"aria-hidden": "true"
		}, null, -1), l("div", le, [O(t.$slots, "default", {}, void 0, !0)])], 4));
	}
}), [["__scopeId", "data-v-ca6db223"]]), de = [
	"src",
	"alt",
	"srcset"
], fe = {
	key: 2,
	class: "fp-avatar__icon"
}, pe = { key: 3 }, me = {
	key: 4,
	class: "fp-avatar__status",
	"aria-label": "在线"
}, he = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpAvatar",
	props: {
		text: { default: "" },
		size: { default: "md" },
		status: {
			type: Boolean,
			default: !1
		},
		src: { default: "" },
		tone: { default: 0 },
		shape: { default: "circle" },
		icon: { default: "" },
		alt: { default: "" },
		srcSet: { default: "" }
	},
	emits: ["error"],
	setup(e, { emit: t }) {
		let n = [
			"linear-gradient(135deg,#667eea,#764ba2)",
			"linear-gradient(135deg,#f093fb,#f5576c)",
			"linear-gradient(135deg,#4facfe,#00f2fe)",
			"linear-gradient(135deg,#43e97b,#38f9d7)",
			"linear-gradient(135deg,#ff9a9e,#fecfef)",
			"linear-gradient(135deg,#a8edea,#fed6e3)"
		], r = e, i = t, o = I(), l = E(!1);
		z(() => r.src, () => {
			l.value = !1;
		});
		function u() {
			l.value = !0, i("error");
		}
		let d = a(() => r.text.slice(0, 1).toUpperCase()), f = a(() => !!r.src && !l.value), p = a(() => f.value ? void 0 : n[r.tone % n.length]);
		return (t, n) => (C(), c("span", {
			class: v(["fp-avatar", [`fp-avatar--${e.size}`, `fp-avatar--${e.shape}`]]),
			style: y(f.value ? void 0 : { background: p.value })
		}, [f.value ? (C(), c("img", {
			key: 0,
			src: e.src,
			alt: e.alt || d.value,
			srcset: e.srcSet || void 0,
			class: "fp-avatar__img",
			onError: u
		}, null, 40, de)) : M(o).fallback ? O(t.$slots, "fallback", {}, void 0, !0, 1) : e.icon ? (C(), c("span", fe, j(e.icon), 1)) : (C(), c("span", pe, j(d.value), 1)), e.status ? (C(), c("span", me)) : s("", !0)], 6));
	}
}), [["__scopeId", "data-v-8a26f9bb"]]), ge = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBackTop",
	props: {
		visibleHeight: { default: 400 },
		visibilityHeight: { default: void 0 },
		right: { default: 40 },
		bottom: { default: 40 },
		target: { default: null },
		duration: { default: 300 }
	},
	emits: ["click"],
	setup(e, { emit: t }) {
		let n = e, i = t, l = E(!1), u = a(() => n.visibilityHeight ?? n.visibleHeight);
		function d() {
			return n.target === void 0 || n.target === null ? window : typeof n.target == "string" ? document.querySelector(n.target) : n.target;
		}
		function f(e) {
			return e === window ? window.scrollY || window.pageYOffset || 0 : e.scrollTop || 0;
		}
		function p(e, t) {
			try {
				e === window ? window.scrollTo({ top: t }) : e.scrollTop = t;
			} catch {}
		}
		function m() {
			let e = d();
			e && (l.value = f(e) > u.value);
		}
		function h(e) {
			let t = f(e);
			if (n.duration <= 0 || t <= 0) {
				p(e, 0);
				return;
			}
			if (typeof requestAnimationFrame > "u") {
				p(e, 0);
				return;
			}
			let r = performance.now(), i = (a) => {
				let o = Math.min(1, (a - r) / n.duration), s = 1 - (1 - o) ** 3;
				p(e, t * (1 - s)), o < 1 && requestAnimationFrame(i);
			};
			requestAnimationFrame(i);
		}
		function g(e) {
			let t = d();
			t && h(t), i("click", e);
		}
		let _ = null;
		x(() => {
			_ = d(), _ && _.addEventListener("scroll", m, { passive: !0 }), window.addEventListener("resize", m), m();
		}), b(() => {
			_ && _.removeEventListener("scroll", m), window.removeEventListener("resize", m);
		});
		let v = a(() => ({
			right: `${n.right}px`,
			bottom: `${n.bottom}px`
		}));
		return (e, t) => (C(), o(r, { name: "bt-fade" }, {
			default: V(() => [l.value ? (C(), c("button", {
				key: 0,
				type: "button",
				class: "fp-back-top",
				style: y(v.value),
				"aria-label": "回到顶部",
				onClick: g
			}, " ↑ ", 4)) : s("", !0)]),
			_: 1
		}));
	}
}), [["__scopeId", "data-v-081ad0ec"]]), _e = {
	key: 0,
	class: "fp-badge__wrap"
}, ve = ["aria-label"], ye = ["aria-label"], be = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBadge",
	props: {
		tone: {},
		type: { default: "danger" },
		dot: {
			type: Boolean,
			default: !1
		},
		value: { default: void 0 },
		max: { default: void 0 },
		color: { default: "" },
		hidden: {
			type: Boolean,
			default: !1
		},
		showZero: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		let n = e, r = I(), i = {
			primary: "fp-badge--blue",
			success: "fp-badge--green",
			warning: "fp-badge--orange",
			danger: "fp-badge--default",
			info: "fp-badge--info"
		}, o = a(() => n.color ? "" : n.tone ? `fp-badge--${n.tone}` : i[n.type ?? "danger"]), l = a(() => n.color ? { background: n.color } : {}), u = a(() => !!r.default), f = a(() => n.value !== void 0 && n.value !== null && n.value !== ""), p = a(() => u.value && (n.dot || f.value)), m = a(() => u.value && !n.dot && !f.value), h = a(() => n.hidden ? !1 : n.dot ? !0 : f.value ? !(Number(n.value) === 0 && !n.showZero) : m.value), g = a(() => {
			if (!f.value) return "";
			let e = n.value;
			return typeof e == "string" ? e : n.max !== void 0 && e > n.max ? `${n.max}+` : String(e);
		});
		return (n, r) => p.value ? (C(), c("span", _e, [O(n.$slots, "default", {}, void 0, !0), h.value ? (C(), c("sup", {
			key: 0,
			class: v(["fp-badge fp-badge--fixed", [o.value, { "fp-badge--dot": e.dot }]]),
			style: y(l.value),
			"aria-label": e.dot ? "新通知" : void 0
		}, [e.dot ? s("", !0) : (C(), c(t, { key: 0 }, [d(j(g.value), 1)], 64))], 14, ve)) : s("", !0)])) : h.value ? (C(), c("span", {
			key: 1,
			class: v(["fp-badge", [o.value, { "fp-badge--dot": e.dot }]]),
			style: y(l.value),
			"aria-label": e.dot ? "新通知" : void 0
		}, [!e.dot && g.value ? (C(), c(t, { key: 0 }, [d(j(g.value), 1)], 64)) : O(n.$slots, "default", {}, void 0, !0, 1)], 14, ye)) : s("", !0);
	}
}), [["__scopeId", "data-v-bed34fc4"]]), xe = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBorderBeam",
	props: {
		color: { default: void 0 },
		size: { default: 2 },
		duration: { default: 6 },
		length: { default: 16 },
		radius: { default: void 0 }
	},
	setup(e) {
		let t = e, n = a(() => ({
			"--fp-beam-color": t.color,
			"--fp-beam-size": `${t.size}px`,
			"--fp-beam-duration": `${t.duration}s`,
			"--fp-beam-length": `${t.length}`,
			"--fp-beam-radius": t.radius,
			"--fp-beam-inset": `${t.size / 2}px`
		}));
		return (e, t) => (C(), c("svg", {
			class: "fp-border-beam",
			style: y(n.value),
			"aria-hidden": "true",
			focusable: "false"
		}, [...t[0] ||= [l("rect", {
			class: "fp-border-beam__rect",
			pathLength: "100"
		}, null, -1)]], 4));
	}
}), [["__scopeId", "data-v-2c1a9b46"]]), Se = ["href", "onClick"], Ce = ["onClick"], we = {
	key: 3,
	class: "fp-breadcrumb__sep",
	"aria-hidden": "true"
}, Te = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBreadcrumb",
	props: {
		items: { default: () => [] },
		separator: { default: "/" },
		size: { default: "md" }
	},
	emits: ["itemClick"],
	setup(e, { emit: n }) {
		let r = e, i = n;
		function a(e) {
			return e.href || e.to;
		}
		function o(e, t) {
			e.disabled || i("itemClick", e, t);
		}
		return (n, i) => (C(), c("nav", {
			class: v(["fp-breadcrumb", `fp-breadcrumb--${r.size}`]),
			"aria-label": "面包屑"
		}, [(C(!0), c(t, null, D(e.items, (r, i) => (C(), c(t, { key: i }, [a(r) && !r.disabled && i < e.items.length - 1 ? (C(), c("a", {
			key: 0,
			class: "fp-breadcrumb__link",
			href: a(r),
			onClick: (e) => o(r, i)
		}, j(r.label), 9, Se)) : i < e.items.length - 1 ? (C(), c("span", {
			key: 1,
			class: v(["fp-breadcrumb__link", { "fp-breadcrumb__link--disabled": r.disabled }]),
			onClick: (e) => o(r, i)
		}, j(r.label), 11, Ce)) : (C(), c("span", {
			key: 2,
			class: v(["fp-breadcrumb__current", { "fp-breadcrumb__current--disabled": r.disabled }]),
			"aria-current": "page"
		}, j(r.label), 3)), i < e.items.length - 1 ? (C(), c("span", we, [O(n.$slots, "separator", {}, () => [d(j(e.separator), 1)], !0)])) : s("", !0)], 64))), 128))], 2));
	}
}), [["__scopeId", "data-v-8f5115ce"]]), Ee = {
	key: 0,
	class: "fp-bubble__avatar"
}, De = { class: "fp-bubble__main" }, Oe = {
	key: 0,
	class: "fp-bubble__header"
}, ke = { class: "fp-bubble__content" }, Ae = {
	key: 0,
	class: "fp-bubble__loader",
	"aria-label": "加载中"
}, je = {
	key: 3,
	class: "fp-bubble__cursor",
	"aria-hidden": "true"
}, Me = {
	key: 1,
	class: "fp-bubble__footer"
}, Ne = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBubble",
	props: {
		content: { default: "" },
		placement: { default: "start" },
		variant: { default: "filled" },
		typing: {
			type: [Boolean, Object],
			default: !1
		},
		loading: {
			type: Boolean,
			default: !1
		}
	},
	emits: ["typingComplete"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = I(), o = a(() => String(n.content ?? "")), u = a(() => n.typing !== !1 && !g()), f = a(() => {
			let e = {
				effect: "typing",
				step: 2,
				interval: 30,
				keepPrefix: !0
			};
			return typeof n.typing == "object" ? {
				...e,
				...n.typing
			} : e;
		}), p = E(n.typing === !1 ? o.value : ""), m = E(0), h;
		function g() {
			return typeof window < "u" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		}
		function _() {
			h !== void 0 && (clearInterval(h), h = void 0);
		}
		function y(e) {
			_();
			let { effect: t, step: n, interval: i } = f.value;
			if (t === "fadeIn") {
				p.value = o.value, m.value += 1, r("typingComplete", p.value);
				return;
			}
			if (e >= o.value.length) {
				p.value = o.value, r("typingComplete", p.value);
				return;
			}
			h = setInterval(() => {
				let e = Math.min(p.value.length + Math.max(1, n), o.value.length);
				p.value = o.value.slice(0, e), p.value.length >= o.value.length && (_(), r("typingComplete", p.value));
			}, Math.max(16, i));
		}
		z([o, u], (e, t) => {
			if (!u.value) {
				_(), p.value = o.value;
				return;
			}
			let { keepPrefix: n } = f.value, r = Array.isArray(t) ? String(t[0] ?? "") : "", i = 0;
			if (n) {
				let e = o.value;
				for (; i < Math.min(r.length, e.length) && r[i] === e[i];) i += 1;
			}
			p.value = o.value.slice(0, i), y(i);
		}, { immediate: !0 }), b(_);
		let x = a(() => !!i.avatar), S = a(() => n.loading);
		return (t, n) => (C(), c("div", { class: v(["fp-bubble", [
			`fp-bubble--${e.placement}`,
			`fp-bubble--${e.variant}`,
			{ "fp-bubble--has-avatar": x.value }
		]]) }, [x.value ? (C(), c("div", Ee, [O(t.$slots, "avatar", {}, void 0, !0)])) : s("", !0), l("div", De, [
			i.header ? (C(), c("div", Oe, [O(t.$slots, "header", {}, void 0, !0)])) : s("", !0),
			l("div", ke, [S.value ? (C(), c("span", Ae, [...n[0] ||= [
				l("i", null, null, -1),
				l("i", null, null, -1),
				l("i", null, null, -1)
			]])) : i.content ? O(t.$slots, "content", {
				text: p.value,
				typing: u.value
			}, void 0, !0, 1) : O(t.$slots, "default", {}, () => [d(j(p.value), 1)], !0, 2), u.value && p.value.length < o.value.length ? (C(), c("span", je)) : s("", !0)]),
			i.footer ? (C(), c("div", Me, [O(t.$slots, "footer", {}, void 0, !0)])) : s("", !0)
		])], 2));
	}
}), [["__scopeId", "data-v-bd98ea16"]]), Pe = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpBubbleList",
	props: {
		items: { default: () => [] },
		roles: { default: () => ({}) },
		autoScroll: {
			type: Boolean,
			default: !0
		},
		height: { default: "420px" }
	},
	emits: ["typingComplete"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E(null), s = E(!0);
		function l() {
			let e = o.value;
			e && (s.value = e.scrollHeight - e.scrollTop - e.clientHeight < 60);
		}
		function p(e = !1) {
			let t = o.value;
			t && t.scrollTo({
				top: t.scrollHeight,
				behavior: e ? "smooth" : "auto"
			});
		}
		x(() => p()), z(() => r.items.map((e) => [
			e.content,
			e.loading,
			e.key
		]), () => {
			r.autoScroll && s.value && _(() => p());
		}, { deep: !0 });
		function m(e) {
			let t = e.role ? r.roles[e.role] ?? {} : {};
			return {
				placement: e.placement ?? t.placement ?? "start",
				variant: e.variant ?? t.variant ?? "filled",
				typing: e.typing ?? t.typing ?? !1,
				avatar: e.avatar ?? t.avatar
			};
		}
		let h = a(() => r.items.map((e) => ({
			item: e,
			conf: m(e)
		})));
		return b(() => {}), (n, r) => (C(), c("div", {
			ref_key: "scrollRef",
			ref: o,
			class: "fp-bubble-list",
			style: y({ height: e.height }),
			role: "log",
			"aria-live": "polite",
			onScrollPassive: l
		}, [(C(!0), c(t, null, D(h.value, ({ item: e, conf: t }) => (C(), c("div", {
			key: e.key,
			class: "fp-bubble-list__item"
		}, [f(Ne, {
			content: e.content,
			placement: t.placement,
			variant: t.variant,
			typing: t.typing,
			loading: e.loading,
			onTypingComplete: (t) => i("typingComplete", e)
		}, u({ _: 2 }, [t.avatar ? {
			name: "avatar",
			fn: V(() => [d(j(t.avatar), 1)]),
			key: "0"
		} : void 0, n.$slots.content ? {
			name: "content",
			fn: V(({ text: t, typing: r }) => [O(n.$slots, "content", {
				item: e,
				text: t,
				typing: r
			}, void 0, !0)]),
			key: "1"
		} : void 0]), 1032, [
			"content",
			"placement",
			"variant",
			"typing",
			"loading",
			"onTypingComplete"
		])]))), 128))], 36));
	}
}), [["__scopeId", "data-v-190f07f9"]]), Fe = [
	"type",
	"disabled",
	"aria-disabled",
	"aria-busy"
], Ie = {
	key: 0,
	class: "fp-btn__spinner",
	"aria-hidden": "true"
}, Le = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpButton",
	props: {
		variant: { default: "primary" },
		size: { default: "md" },
		icon: {
			type: Boolean,
			default: !1
		},
		disabled: {
			type: Boolean,
			default: !1
		},
		loading: {
			type: Boolean,
			default: !1
		},
		nativeType: { default: "button" }
	},
	setup(e) {
		let t = e, n = a(() => t.disabled || t.loading), r = a(() => [
			"fp-btn",
			`fp-btn--${t.variant}`,
			`fp-btn--${t.size}`,
			{
				"fp-btn--icon": t.icon,
				"fp-btn--loading": t.loading
			}
		]);
		return (t, i) => (C(), c("button", {
			type: e.nativeType,
			class: v(r.value),
			disabled: n.value,
			"aria-disabled": n.value || void 0,
			"aria-busy": e.loading || void 0
		}, [e.loading ? (C(), c("span", Ie)) : s("", !0), O(t.$slots, "default", {}, void 0, !0)], 10, Fe));
	}
}), [["__scopeId", "data-v-d34b290e"]]);
//#endregion
//#region src/composables/useSpring.ts
function Q(e = {}) {
	let { stiffness: t = 320, damping: n = 26, mass: r = 1 } = e, i = E(0), a = E(0), o = 0, s = 0, c = 0, l = (e) => {
		c === 0 && (c = e);
		let u = Math.min((e - c) / 1e3, 1 / 30);
		c = e;
		let d = -t * (i.value - o), f = -n * a.value;
		if (a.value += (d + f) / r * u, i.value += a.value * u, Math.abs(i.value - o) < .005 && Math.abs(a.value) < .01) {
			i.value = o, a.value = 0, c = 0, s = 0;
			return;
		}
		s = requestAnimationFrame(l);
	}, u = (e) => {
		o = e, s ||= requestAnimationFrame(l);
	}, d = (e) => {
		i.value = e, a.value = 0;
	}, f = () => {
		s && cancelAnimationFrame(s), s = 0, c = 0;
	};
	return m() && S(f), {
		value: i,
		velocity: a,
		setTarget: u,
		setValue: d,
		stop: f
	};
}
//#endregion
//#region src/components/fp/FpButtonGroup.vue?vue&type=script&setup=true&lang.ts
var Re = [
	"disabled",
	"aria-checked",
	"onClick"
], ze = {
	key: 0,
	class: "fp-btn-group__icon"
}, Be = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpButtonGroup",
	props: {
		items: {},
		modelValue: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		block: {
			type: Boolean,
			default: !1
		}
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: n }) {
		let r = e, i = n, a = E(null), o = E([]), u = E(0), f = Q(), p = Q(), m = (e) => {
			let t = a.value.getBoundingClientRect(), n = o.value[e].getBoundingClientRect();
			return {
				x: n.left - t.left - 2,
				w: n.width
			};
		}, h = () => {
			let e = a.value.querySelector(".fp-btn-group__slider");
			e && (e.style.transform = `translateX(${f.value.value}px)`, e.style.width = p.value.value + "px");
		};
		z([f.value, p.value], h);
		function g(e) {
			if (r.disabled || r.items[e]?.disabled || e === u.value) return;
			u.value = e, i("update:modelValue", r.items[e].value), i("change", r.items[e].value);
			let t = m(e);
			f.setTarget(t.x), p.setTarget(t.w);
		}
		function y() {
			if (!a.value) return;
			let e = m(u.value);
			f.setValue(e.x), p.setValue(e.w), h();
		}
		function S() {
			if (o.value = Array.from(a.value?.querySelectorAll(".fp-btn-group__btn") ?? []), !o.value.length) return;
			let e = Math.max(0, r.items.findIndex((e) => e.value === r.modelValue));
			u.value = e >= 0 ? e : 0;
			let t = m(u.value);
			f.setValue(t.x), p.setValue(t.w), h();
		}
		return z(() => r.modelValue, (e) => {
			let t = r.items.findIndex((t) => t.value === e);
			t >= 0 && t !== u.value && (u.value = t, _(() => {
				let e = m(t);
				f.setTarget(e.x), p.setTarget(e.w);
			}));
		}), x(() => {
			S(), window.addEventListener("resize", y);
		}), b(() => window.removeEventListener("resize", y)), (n, r) => (C(), c("div", {
			ref_key: "container",
			ref: a,
			class: v(["fp-btn-group", [`fp-btn-group--${e.size}`, {
				"fp-btn-group--block": e.block,
				"fp-btn-group--disabled": e.disabled
			}]]),
			role: "group",
			"aria-label": "按钮组"
		}, [r[0] ||= l("div", { class: "fp-btn-group__slider" }, null, -1), (C(!0), c(t, null, D(e.items, (t, n) => (C(), c("button", {
			key: t.value,
			ref_for: !0,
			ref_key: "btnEls",
			ref: o,
			type: "button",
			class: v(["fp-btn-group__btn", {
				active: u.value === n,
				"fp-btn-group__btn--disabled": t.disabled
			}]),
			disabled: e.disabled || t.disabled,
			role: "radio",
			"aria-checked": u.value === n,
			onClick: (e) => g(n)
		}, [t.icon ? (C(), c("span", ze, j(t.icon), 1)) : s("", !0), d(" " + j(t.label), 1)], 10, Re))), 128))], 2));
	}
}), [["__scopeId", "data-v-791f793f"]]), Ve = {
	key: 0,
	class: "fp-card__header"
}, He = { class: "fp-card__header-left" }, Ue = {
	key: 0,
	class: "fp-card__header-extra"
}, We = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCard",
	props: {
		hoverable: {
			type: Boolean,
			default: !1
		},
		shadow: { default: "always" },
		bordered: {
			type: Boolean,
			default: !0
		},
		bodyStyle: { default: () => ({}) }
	},
	setup(e) {
		let t = e, n = I(), r = a(() => !!(n.header || n.extra));
		return (e, n) => (C(), c("div", { class: v(["fp-card", [`fp-card--shadow-${t.shadow}`, {
			"fp-card--hoverable": t.hoverable,
			"fp-card--bordered": t.bordered
		}]]) }, [
			r.value ? (C(), c("div", Ve, [l("div", He, [O(e.$slots, "header", {}, void 0, !0)]), e.$slots.extra ? (C(), c("div", Ue, [O(e.$slots, "extra", {}, void 0, !0)])) : s("", !0)])) : s("", !0),
			l("div", {
				class: "fp-card__body",
				style: y(t.bodyStyle)
			}, [O(e.$slots, "default", {}, void 0, !0)], 4),
			O(e.$slots, "footer", {}, void 0, !0)
		], 2));
	}
}), [["__scopeId", "data-v-1b65ab29"]]), Ge = ["innerHTML"], Ke = {
	key: 2,
	class: "fp-carousel__indicators"
}, qe = ["aria-label", "onClick"], Je = 50, Ye = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCarousel",
	props: {
		items: {},
		height: { default: 240 },
		autoplay: {
			type: Boolean,
			default: !0
		},
		interval: { default: 3e3 },
		indicators: {
			type: Boolean,
			default: !0
		},
		arrows: {
			type: Boolean,
			default: !0
		},
		arrow: { default: "hover" },
		indicatorPosition: { default: "" },
		loop: {
			type: Boolean,
			default: !0
		},
		direction: { default: "horizontal" },
		pauseOnHover: {
			type: Boolean,
			default: !0
		},
		initialIndex: { default: 0 }
	},
	emits: ["change"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E(r.initialIndex), u = null, d = a(() => r.arrows === !1 ? "never" : r.arrow), f = a(() => d.value !== "never" && r.items.length > 1), p = a(() => r.indicators === !1 ? "none" : r.indicatorPosition), m = a(() => p.value !== "none" && r.items.length > 1), h = a(() => r.direction === "vertical"), g = a(() => {
			let e = `-${o.value * 100}%`;
			return h.value ? { transform: `translateY(${e})` } : { transform: `translateX(${e})` };
		});
		function _(e) {
			let t = r.items.length;
			if (t === 0) return;
			let n = o.value, a;
			a = r.loop ? (e + t) % t : Math.max(0, Math.min(t - 1, e)), a !== n && (o.value = a, i("change", o.value, n));
		}
		function S() {
			_(o.value + 1);
		}
		function w() {
			_(o.value - 1);
		}
		function T() {
			!r.autoplay || r.items.length <= 1 || (O(), u = setInterval(S, r.interval));
		}
		function O() {
			u &&= (clearInterval(u), null);
		}
		function k() {
			r.pauseOnHover && O();
		}
		function A() {
			r.pauseOnHover && T();
		}
		let j = 0, M = 0;
		function N(e) {
			j = e.touches[0]?.clientX ?? 0, M = e.touches[0]?.clientY ?? 0, O();
		}
		function P(e) {
			let t = e.changedTouches[0];
			if (t) {
				let e = t.clientX - j, n = t.clientY - M;
				h.value ? Math.abs(n) > Je && Math.abs(n) > Math.abs(e) && (n > 0 ? w() : S()) : Math.abs(e) > Je && Math.abs(e) > Math.abs(n) && (e > 0 ? w() : S());
			}
			T();
		}
		return x(() => {
			T();
		}), b(() => {
			O();
		}), z(() => r.autoplay, (e) => {
			e ? T() : O();
		}), (n, r) => (C(), c("div", {
			class: v(["fp-carousel", {
				"fp-carousel--vertical": h.value,
				"fp-carousel--arrow-hover": d.value === "hover",
				"fp-carousel--indicators-outside": p.value === "outside"
			}]),
			style: y({ height: typeof e.height == "number" ? `${e.height}px` : e.height }),
			onMouseenter: k,
			onMouseleave: A,
			onTouchstartPassive: N,
			onTouchendPassive: P
		}, [
			l("div", {
				class: "fp-carousel__track",
				style: y(g.value)
			}, [(C(!0), c(t, null, D(e.items, (e, t) => (C(), c("div", {
				key: t,
				class: "fp-carousel__slide",
				innerHTML: e
			}, null, 8, Ge))), 128))], 4),
			f.value ? (C(), c("button", {
				key: 0,
				class: "fp-carousel__arrow fp-carousel__arrow--prev",
				"aria-label": "上一张",
				onClick: w
			}, " ‹ ")) : s("", !0),
			f.value ? (C(), c("button", {
				key: 1,
				class: "fp-carousel__arrow fp-carousel__arrow--next",
				"aria-label": "下一张",
				onClick: S
			}, " › ")) : s("", !0),
			m.value ? (C(), c("div", Ke, [(C(!0), c(t, null, D(e.items, (e, t) => (C(), c("button", {
				key: t,
				class: v(["fp-carousel__indicator", { "fp-carousel__indicator--active": t === o.value }]),
				"aria-label": `跳转到第 ${t + 1} 张`,
				onClick: (e) => _(t)
			}, null, 10, qe))), 128))])) : s("", !0)
		], 38));
	}
}), [["__scopeId", "data-v-939ad8de"]]);
//#endregion
//#region src/composables/useClickOutside.ts
function Xe(e, t) {
	function n(n) {
		if (!e.value) return;
		let r = n.target;
		e.value.contains(r) || t();
	}
	x(() => {
		document.addEventListener("mousedown", n), document.addEventListener("touchstart", n);
	}), b(() => {
		document.removeEventListener("mousedown", n), document.removeEventListener("touchstart", n);
	});
}
//#endregion
//#region src/components/fp/fieldKey.ts
var Ze = Symbol("FpField");
//#endregion
//#region src/components/fp/useFieldControl.ts
function Qe(e, t = {}) {
	let n = N(), r = h(Ze, null), i = a(() => {
		let e = n["aria-invalid"];
		return e !== void 0 && e !== !1 && e !== "false";
	}), o = a(() => !!(t.invalid?.() || i.value || r?.invalid.value)), s = a(() => !!(t.disabled?.() || r?.disabled.value)), c = a(() => [
		t.helpId?.(),
		r?.hasDescription.value ? r.descId : null,
		r?.hasError.value ? r.errId : null
	].filter(Boolean).join(" ") || void 0);
	return r && (r.controlId.value = e, b(() => {
		r.controlId.value === e && (r.controlId.value = null);
	})), {
		ctx: r,
		isInvalid: o,
		isDisabled: s,
		describedBy: c
	};
}
//#endregion
//#region src/components/fp/FpCascader.vue?vue&type=script&setup=true&lang.ts
var $e = [
	"aria-expanded",
	"aria-invalid",
	"aria-describedby"
], et = ["placeholder"], tt = ["onClick"], nt = {
	key: 2,
	class: "fp-cascader__label"
}, rt = {
	key: 3,
	class: "fp-cascader__placeholder"
}, it = ["aria-multiselectable"], at = {
	key: 0,
	class: "fp-cascader__empty"
}, ot = [
	"aria-selected",
	"disabled",
	"onClick"
], st = {
	key: 1,
	class: "fp-cascader__columns"
}, ct = [
	"aria-selected",
	"disabled",
	"onClick"
], lt = { class: "fp-cascader__option-label" }, ut = {
	key: 0,
	class: "fp-cascader__option-arrow"
}, dt = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCascader",
	props: {
		modelValue: { default: null },
		options: { default: () => [] },
		placeholder: { default: "请选择" },
		disabled: {
			type: Boolean,
			default: !1
		},
		clearable: {
			type: Boolean,
			default: !1
		},
		filterable: {
			type: Boolean,
			default: !1
		},
		multiple: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		separator: { default: " / " }
	},
	emits: [
		"update:modelValue",
		"change",
		"visibleChange",
		"clear"
	],
	setup(e, { emit: i }) {
		let u = e, p = i, m = P(), h = `${m}-list`, { isInvalid: g, describedBy: b } = Qe(m), x = E(null), S = E(null), w = E(!1), T = E(""), O = E([]), k = E({});
		function A() {
			let e = x.value;
			if (!e) return;
			let t = e.getBoundingClientRect(), n = window.innerHeight - t.bottom, r = n < 280 && t.top > n;
			k.value = {
				top: r ? `${t.top - 8}px` : `${t.bottom + 6}px`,
				left: `${t.left}px`,
				transform: r ? "translateY(-100%)" : "none"
			};
		}
		let N = a(() => {
			let e = [u.options];
			for (let t of O.value) t.children && t.children.length > 0 && e.push(t.children);
			return e;
		});
		function F(e) {
			let t = [], n = u.options;
			for (let r of e) {
				let e = n.find((e) => e.value === r);
				if (!e) break;
				t.push(e), n = e.children ?? [];
			}
			return t;
		}
		let I = a(() => {
			if (u.multiple || !Array.isArray(u.modelValue)) return "";
			let e = u.modelValue;
			return e.length === 0 ? "" : F(e).map((e) => e.label).join(u.separator);
		}), R = a(() => {
			if (!u.multiple) return [];
			let e = u.modelValue;
			return Array.isArray(e) ? e.map((e) => F(e)) : [];
		}), B = a(() => (u.multiple, Array.isArray(u.modelValue) && u.modelValue.length > 0));
		function U() {
			u.disabled || (w.value = !w.value, w.value ? (T.value = "", !u.multiple && Array.isArray(u.modelValue) && (O.value = F(u.modelValue).slice(0, -1)), _(A), p("visibleChange", !0), u.filterable && _(() => S.value?.focus())) : (O.value = [], T.value = "", p("visibleChange", !1)));
		}
		function G() {
			w.value && (w.value = !1, O.value = [], T.value = "", p("visibleChange", !1));
		}
		Xe(x, G);
		function K(e, t) {
			if (e.disabled) return;
			if (e.children && e.children.length > 0) {
				O.value = [...O.value.slice(0, t), e];
				return;
			}
			let n = [...O.value.slice(0, t).map((e) => e.value), e.value];
			if (u.multiple) {
				let e = Array.isArray(u.modelValue) ? u.modelValue : [], t = e.some((e) => e.length === n.length && e.every((e, t) => e === n[t])) ? e.filter((e) => !e.every((e, t) => e === n[t])) : [...e, n];
				p("update:modelValue", t), p("change", t);
			} else p("update:modelValue", n), p("change", n), G();
		}
		function ee(e, t) {
			return O.value[t]?.value === e.value;
		}
		function q(e, t) {
			if (u.multiple) {
				let n = Array.isArray(u.modelValue) ? u.modelValue : [], r = [...O.value.slice(0, t).map((e) => e.value), e.value];
				return n.some((e) => e.length === r.length && e.every((e, t) => e === r[t]));
			}
			if (!Array.isArray(u.modelValue)) return !1;
			let n = u.modelValue, r = [...O.value.slice(0, t).map((e) => e.value), e.value];
			return r.length === n.length && r.every((e, t) => e === n[t]);
		}
		let J = a(() => {
			let e = [], t = (n, r, i) => {
				for (let a of n) {
					let n = [...r, a.value], o = [...i, a.label];
					a.children && a.children.length > 0 ? t(a.children, n, o) : e.push({
						path: n,
						label: o.join(u.separator),
						leaf: a
					});
				}
			};
			return t(u.options, [], []), e;
		}), Y = a(() => {
			if (!T.value) return [];
			let e = T.value.toLowerCase();
			return J.value.filter((t) => t.label.toLowerCase().includes(e));
		});
		function te(e) {
			if (!e.leaf.disabled) {
				if (u.multiple) {
					let t = Array.isArray(u.modelValue) ? u.modelValue : [], n = t.some((t) => t.length === e.path.length && t.every((t, n) => t === e.path[n])) ? t.filter((t) => !t.every((t, n) => t === e.path[n])) : [...t, e.path];
					p("update:modelValue", n), p("change", n);
				} else p("update:modelValue", e.path), p("change", e.path), G();
			}
		}
		function X(e) {
			e.stopPropagation();
			let t = u.multiple ? [] : null;
			p("update:modelValue", t), p("change", t), p("clear");
		}
		function ne(e) {
			let t = e.map((e) => e.value), n = (Array.isArray(u.modelValue) ? u.modelValue : []).filter((e) => !(e.length === t.length && e.every((e, n) => e === t[n])));
			p("update:modelValue", n), p("change", n);
		}
		function Z(e) {
			u.disabled || e.key === "Escape" && w.value && (e.preventDefault(), G());
		}
		return z(() => u.filterable, () => {
			w.value && u.filterable && _(() => S.value?.focus());
		}), (i, a) => (C(), c("div", {
			ref_key: "wrapperRef",
			ref: x,
			class: v(["fp-cascader", [`fp-cascader--${e.size}`, {
				"fp-cascader--open": w.value,
				"fp-cascader--disabled": e.disabled,
				"fp-cascader--error": M(g)
			}]])
		}, [l("div", {
			class: "fp-cascader__trigger",
			role: "combobox",
			"aria-expanded": w.value,
			"aria-controls": h,
			"aria-haspopup": "listbox",
			"aria-invalid": M(g) || void 0,
			"aria-describedby": M(b),
			tabindex: "0",
			onClick: U,
			onKeydown: Z
		}, [
			e.filterable && w.value ? H((C(), c("input", {
				key: 0,
				ref_key: "inputRef",
				ref: S,
				"onUpdate:modelValue": a[0] ||= (e) => T.value = e,
				class: "fp-cascader__input",
				placeholder: B.value ? "" : e.placeholder,
				onKeydown: Z
			}, null, 40, et)), [[L, T.value]]) : e.multiple && R.value.length > 0 ? (C(!0), c(t, { key: 1 }, D(R.value, (t, n) => (C(), c("span", {
				key: n,
				class: "fp-cascader__tag"
			}, [d(j(t.map((e) => e.label).join(e.separator)) + " ", 1), l("button", {
				type: "button",
				class: "fp-cascader__tag-close",
				"aria-label": "移除",
				onClick: W((e) => ne(t), ["stop"])
			}, "×", 8, tt)]))), 128)) : I.value ? (C(), c("span", nt, j(I.value), 1)) : s("", !0),
			!B.value && !(e.filterable && w.value) ? (C(), c("span", rt, j(e.placeholder), 1)) : s("", !0),
			e.clearable && B.value && !e.disabled ? (C(), c("button", {
				key: 4,
				type: "button",
				class: "fp-cascader__clear",
				"aria-label": "清除",
				onClick: X
			}, " × ")) : s("", !0),
			l("span", { class: v(["fp-cascader__arrow", { "fp-cascader__arrow--up": w.value }]) }, "▾", 2)
		], 40, $e), (C(), o(n, { to: "body" }, [f(r, { name: "cascader-dd" }, {
			default: V(() => [w.value ? (C(), c("div", {
				key: 0,
				id: h,
				class: "fp-cascader__dropdown",
				style: y(k.value),
				role: "listbox",
				"aria-multiselectable": e.multiple || void 0,
				onMousedown: a[1] ||= W(() => {}, ["stop"])
			}, [e.filterable && T.value ? (C(), c(t, { key: 0 }, [Y.value.length === 0 ? (C(), c("div", at, " 无匹配数据 ")) : s("", !0), (C(!0), c(t, null, D(Y.value, (e) => (C(), c("button", {
				key: e.label,
				type: "button",
				class: v(["fp-cascader__option", { "fp-cascader__option--disabled": e.leaf.disabled }]),
				role: "option",
				"aria-selected": q(e.leaf, e.path.length - 1),
				disabled: e.leaf.disabled,
				onClick: (t) => te(e)
			}, j(e.label), 11, ot))), 128))], 64)) : (C(), c("div", st, [(C(!0), c(t, null, D(N.value, (e, n) => (C(), c("div", {
				key: n,
				class: "fp-cascader__column"
			}, [(C(!0), c(t, null, D(e, (e) => (C(), c("button", {
				key: e.value,
				type: "button",
				class: v(["fp-cascader__option", {
					"fp-cascader__option--active": ee(e, n),
					"fp-cascader__option--selected": q(e, n),
					"fp-cascader__option--disabled": e.disabled
				}]),
				role: "option",
				"aria-selected": q(e, n),
				disabled: e.disabled,
				onClick: (t) => K(e, n)
			}, [l("span", lt, j(e.label), 1), e.children && e.children.length > 0 ? (C(), c("span", ut, "›")) : s("", !0)], 10, ct))), 128))]))), 128))]))], 44, it)) : s("", !0)]),
			_: 1
		})]))], 2));
	}
}), [["__scopeId", "data-v-88ffe812"]]), ft = Symbol("checkboxGroup"), pt = ["for"], mt = [
	"id",
	"checked",
	"disabled",
	"aria-label"
], ht = { class: "fp-checkbox__label" }, gt = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCheckbox",
	props: {
		modelValue: {
			type: Boolean,
			default: !1
		},
		checked: {
			type: Boolean,
			default: void 0
		},
		value: { default: void 0 },
		disabled: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		indeterminate: {
			type: Boolean,
			default: !1
		},
		label: { default: "" },
		ariaLabel: { default: void 0 }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = h(ft, null), o = P(), s = a(() => i ? n.value !== void 0 && i.modelValue.includes(n.value) : n.checked ?? n.modelValue), u = a(() => n.indeterminate && !s.value), d = a(() => i?.size ?? n.size), f = a(() => !!(n.disabled || i && (i.disabled || i.max > 0 && !s.value && i.modelValue.length >= i.max)));
		function p() {
			if (i && n.value !== void 0) {
				let e = n.value, t = i.modelValue, a = t.includes(e);
				if (!a && i.max > 0 && t.length >= i.max || a && i.min > 0 && t.length <= i.min) return;
				i.toggle(e), r("change", a ? t.filter((t) => t !== e) : [...t, e]);
				return;
			}
			let e = !s.value;
			r("update:modelValue", e), r("change", e);
		}
		return (t, n) => (C(), c("label", {
			class: v(["fp-checkbox", [`size-${d.value}`, {
				checked: s.value,
				indeterminate: u.value,
				disabled: f.value
			}]]),
			for: M(o)
		}, [
			l("input", {
				id: M(o),
				class: "fp-checkbox__input",
				type: "checkbox",
				checked: s.value,
				disabled: f.value,
				"aria-label": e.ariaLabel || void 0,
				onChange: p
			}, null, 40, mt),
			n[0] ||= l("span", {
				class: "fp-checkbox__box",
				"aria-hidden": "true"
			}, [l("svg", {
				width: "12",
				height: "12",
				viewBox: "0 0 12 12",
				fill: "none"
			}, [l("path", {
				d: "M2 6L5 9L10 3",
				stroke: "#fff",
				"stroke-width": "2",
				"stroke-linecap": "round",
				"stroke-linejoin": "round"
			})])], -1),
			l("span", ht, [O(t.$slots, "default", {}, void 0, !0)])
		], 10, pt));
	}
}), [["__scopeId", "data-v-174370f2"]]), _t = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCheckboxGroup",
	props: {
		modelValue: { default: () => [] },
		size: { default: "md" },
		disabled: {
			type: Boolean,
			default: !1
		},
		min: { default: 0 },
		max: { default: 0 },
		direction: { default: "horizontal" }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: t }) {
		let n = e, r = t;
		function i(e) {
			let t = n.modelValue.indexOf(e), i = [...n.modelValue];
			if (t > -1) {
				if (n.min > 0 && i.length <= n.min) return;
				i.splice(t, 1);
			} else {
				if (n.max > 0 && i.length >= n.max) return;
				i.push(e);
			}
			r("update:modelValue", i), r("change", i);
		}
		return w(ft, {
			get modelValue() {
				return n.modelValue;
			},
			get size() {
				return n.size;
			},
			get disabled() {
				return n.disabled;
			},
			get min() {
				return n.min;
			},
			get max() {
				return n.max;
			},
			toggle: i
		}), (t, n) => (C(), c("div", { class: v(["fp-checkbox-group", `fp-checkbox-group--${e.direction}`]) }, [O(t.$slots, "default", {}, void 0, !0)], 2));
	}
}), [["__scopeId", "data-v-b2a34f00"]]), vt = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpCol",
	props: {
		span: { default: 24 },
		offset: { default: 0 },
		push: { default: 0 },
		pull: { default: 0 },
		xs: {},
		sm: {},
		md: {},
		lg: {},
		xl: {},
		tag: { default: "div" }
	},
	setup(e) {
		let t = e, n = (e) => `${e / 24 * 100}%`;
		function r(e, t) {
			return e === void 0 ? null : typeof e == "number" ? {
				span: e,
				offset: 0,
				push: 0,
				pull: 0
			} : {
				span: e.span ?? t.span,
				offset: e.offset ?? 0,
				push: e.push ?? 0,
				pull: e.pull ?? 0
			};
		}
		let i = a(() => {
			let e = {
				span: t.span,
				offset: t.offset,
				push: t.push,
				pull: t.pull
			}, i = r(t.xs, e) ?? e, a = {}, o = (e, t) => {
				a[`--fp-col-${e}-span`] = n(t.span), a[`--fp-col-${e}-offset`] = n(t.offset), a[`--fp-col-${e}-translate`] = t.push || t.pull ? `translateX(${(t.push - t.pull) / 24 * 100}%)` : "none";
			};
			o("xs", i);
			for (let e of [
				"sm",
				"md",
				"lg",
				"xl"
			]) {
				let n = r(t[e], i);
				n && o(e, n);
			}
			return a;
		});
		return (t, n) => (C(), o(A(e.tag), {
			class: "fp-col",
			style: y(i.value)
		}, {
			default: V(() => [O(t.$slots, "default", {}, void 0, !0)]),
			_: 3
		}, 8, ["style"]));
	}
}), [["__scopeId", "data-v-56be0a5c"]]), yt = {
	class: "fp-conversations",
	"aria-label": "会话列表"
}, bt = {
	key: 0,
	class: "fp-conversations__group"
}, xt = [
	"aria-current",
	"disabled",
	"onClick"
], St = { class: "fp-conversations__icon" }, Ct = { class: "fp-conversations__label" }, wt = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpConversations",
	props: {
		items: { default: () => [] },
		activeKey: { default: null }
	},
	emits: ["update:activeKey", "activeChange"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = a(() => {
			if (!r.items.some((e) => e.group !== void 0)) return [{
				group: null,
				items: r.items
			}];
			let e = [], t = /* @__PURE__ */ new Map();
			for (let n of r.items) {
				let r = n.group ?? "";
				t.has(r) || (t.set(r, []), e.push(r)), t.get(r).push(n);
			}
			return e.map((e) => ({
				group: e || null,
				items: t.get(e)
			}));
		});
		function u(e) {
			e.disabled || e.key === f.value || (d.value = e.key, i("update:activeKey", e.key), i("activeChange", e.key, e));
		}
		let d = E(null), f = a(() => r.activeKey ?? d.value);
		return (e, n) => (C(), c("nav", yt, [(C(!0), c(t, null, D(o.value, (n) => (C(), c(t, { key: n.group ?? "__default__" }, [n.group === null ? s("", !0) : (C(), c("div", bt, j(n.group), 1)), (C(!0), c(t, null, D(n.items, (t) => (C(), c("button", {
			key: t.key,
			type: "button",
			class: v(["fp-conversations__item", {
				"fp-conversations__item--active": t.key === f.value,
				"fp-conversations__item--disabled": t.disabled
			}]),
			"aria-current": t.key === f.value ? "true" : void 0,
			disabled: t.disabled,
			onClick: (e) => u(t)
		}, [l("span", St, [O(e.$slots, "icon", { item: t }, void 0, !0)]), l("span", Ct, j(t.label), 1)], 10, xt))), 128))], 64))), 128))]));
	}
}), [["__scopeId", "data-v-25cb125d"]]), Tt = ["aria-expanded"], Et = ["aria-expanded"], Dt = {
	key: 0,
	class: "fp-datepicker__value"
}, Ot = {
	key: 1,
	class: "fp-datepicker__placeholder"
}, kt = {
	key: 0,
	class: "fp-datepicker__shortcuts"
}, At = ["onClick"], jt = { class: "fp-datepicker__body" }, Mt = { class: "fp-datepicker__pane" }, Nt = { class: "fp-datepicker__header" }, Pt = { class: "fp-datepicker__title" }, Ft = { class: "fp-datepicker__weekdays" }, It = { class: "fp-datepicker__grid" }, Lt = ["onClick"], Rt = { class: "fp-datepicker__pane" }, zt = { class: "fp-datepicker__header" }, Bt = { class: "fp-datepicker__title" }, Vt = { class: "fp-datepicker__weekdays" }, Ht = { class: "fp-datepicker__grid" }, Ut = ["onClick"], Wt = { class: "fp-datepicker__header" }, Gt = { class: "fp-datepicker__title" }, Kt = { class: "fp-datepicker__months" }, qt = ["onClick"], Jt = {
	key: 0,
	class: "fp-datetime__preview"
}, Yt = { class: "fp-datepicker__header" }, Xt = { class: "fp-datepicker__weekdays" }, Zt = { class: "fp-datepicker__grid" }, Qt = ["onClick"], $t = { class: "fp-datetime__unit" }, en = {
	ref: "(el) => { timeColRefs[0] = el as HTMLElement }",
	class: "fp-datetime__time-col"
}, tn = ["data-val", "onClick"], nn = { class: "fp-datetime__unit" }, rn = {
	ref: "(el) => { timeColRefs[1] = el as HTMLElement }",
	class: "fp-datetime__time-col"
}, an = ["data-val", "onClick"], on = { class: "fp-datetime__unit" }, sn = {
	ref: "(el) => { timeColRefs[2] = el as HTMLElement }",
	class: "fp-datetime__time-col"
}, cn = ["data-val", "onClick"], ln = {
	key: 3,
	class: "fp-datepicker__footer"
}, un = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpDatePicker",
	props: {
		modelValue: { default: null },
		type: { default: "date" },
		placeholder: { default: "选择日期" },
		startPlaceholder: { default: "开始日期" },
		endPlaceholder: { default: "结束日期" },
		disabled: {
			type: Boolean,
			default: !1
		},
		clearable: {
			type: Boolean,
			default: !0
		},
		shortcuts: { default: () => [] }
	},
	emits: [
		"update:modelValue",
		"change",
		"visibleChange",
		"shortcutClick"
	],
	setup(e, { emit: i }) {
		let u = e, d = i, p = E(null), m = E(!1), h = E({}), g = E("date"), b = E(/* @__PURE__ */ new Date()), x = E(/* @__PURE__ */ new Date()), S = E(null), w = E(null), T = E(!1), O = E(0), k = E(0), A = E(0), N = E([]);
		function P(e) {
			return e < 10 ? `0${e}` : String(e);
		}
		function F(e) {
			return `${e.getFullYear()}-${P(e.getMonth() + 1)}-${P(e.getDate())}`;
		}
		function I(e) {
			return `${e.getFullYear()}-${P(e.getMonth() + 1)}`;
		}
		function L(e, t, n) {
			return `${P(e)}:${P(t)}:${P(n)}`;
		}
		function R(e) {
			return `${F(e)} ${L(e.getHours(), e.getMinutes(), e.getSeconds())}`;
		}
		function z(e) {
			let t = e.match(/^(\d{4})-(\d{2})-(\d{2})/);
			return t ? new Date(Number(t[1]), Number(t[2]) - 1, Number(t[3])) : null;
		}
		function B(e) {
			let t = z(e);
			if (!t) return null;
			let n = e.match(/(\d{2}):(\d{2}):(\d{2})/);
			return {
				date: t,
				h: n ? Number(n[1]) : 0,
				m: n ? Number(n[2]) : 0,
				s: n ? Number(n[3]) : 0
			};
		}
		function H(e, t) {
			return e.getFullYear() === t.getFullYear() && e.getMonth() === t.getMonth() && e.getDate() === t.getDate();
		}
		let U = /* @__PURE__ */ new Date(), G = a(() => !u.modelValue || Array.isArray(u.modelValue) ? null : z(u.modelValue)), K = a(() => {
			if (!u.modelValue || Array.isArray(u.modelValue)) return null;
			let e = u.modelValue.match(/^(\d{4})-(\d{2})/);
			return e ? new Date(Number(e[1]), Number(e[2]) - 1, 1) : null;
		}), ee = a(() => !u.modelValue || Array.isArray(u.modelValue) ? null : B(u.modelValue)), q = a(() => {
			if (!Array.isArray(u.modelValue) || u.modelValue.length !== 2) return null;
			let e = z(u.modelValue[0]), t = z(u.modelValue[1]);
			return !e || !t ? null : [e, t];
		}), J = a(() => !u.modelValue || Array.isArray(u.modelValue) ? "" : u.modelValue), Y = a(() => Array.isArray(u.modelValue) ? u.modelValue?.[0] ?? "" : ""), te = a(() => Array.isArray(u.modelValue) ? u.modelValue?.[1] ?? "" : ""), X = a(() => F(G.value ?? new Date(b.value))), ne = a(() => L(O.value, k.value, A.value));
		function Z(e) {
			let t = e.getFullYear(), n = e.getMonth(), r = (new Date(t, n, 1).getDay() + 6) % 7, i = new Date(t, n + 1, 0).getDate(), a = new Date(t, n, 0).getDate(), o = [];
			for (let e = r - 1; e >= 0; e--) o.push({
				date: new Date(t, n - 1, a - e),
				inMonth: !1
			});
			for (let e = 1; e <= i; e++) o.push({
				date: new Date(t, n, e),
				inMonth: !0
			});
			for (; o.length < 42;) {
				let e = o[o.length - 1].date;
				o.push({
					date: new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1),
					inMonth: !1
				});
			}
			return o;
		}
		let re = a(() => Z(b.value)), ie = a(() => Z(x.value)), ae = [
			"一",
			"二",
			"三",
			"四",
			"五",
			"六",
			"日"
		], oe = [
			"1月",
			"2月",
			"3月",
			"4月",
			"5月",
			"6月",
			"7月",
			"8月",
			"9月",
			"10月",
			"11月",
			"12月"
		];
		function se(e) {
			return S.value && w.value ? e >= S.value && e <= w.value : q.value ? e >= q.value[0] && e <= q.value[1] : !1;
		}
		function ce(e) {
			let t = S.value ?? q.value?.[0];
			return t ? H(e, t) : !1;
		}
		function le(e) {
			let t = w.value ?? q.value?.[1];
			return t ? H(e, t) : !1;
		}
		function ue(e = 1) {
			let t = e === 1 ? b : x;
			t.value = new Date(t.value.getFullYear(), t.value.getMonth() - 1, 1);
		}
		function de(e = 1) {
			let t = e === 1 ? b : x;
			t.value = new Date(t.value.getFullYear(), t.value.getMonth() + 1, 1);
		}
		function fe(e = 1) {
			let t = e === 1 ? b : x;
			t.value = new Date(t.value.getFullYear() - 1, t.value.getMonth(), 1);
		}
		function pe(e = 1) {
			let t = e === 1 ? b : x;
			t.value = new Date(t.value.getFullYear() + 1, t.value.getMonth(), 1);
		}
		function me(e) {
			if (u.type === "daterange") {
				if (!T.value) S.value = e, w.value = null, T.value = !0;
				else {
					if (e < S.value) {
						S.value = e;
						return;
					}
					w.value = e;
					let t = [F(S.value), F(e)];
					d("update:modelValue", t), d("change", t), T.value = !1, De();
				}
				return;
			}
			if (u.type === "datetime") {
				let t = new Date(e);
				t.setHours(O.value, k.value, A.value), d("update:modelValue", R(t));
				return;
			}
			let t = F(e);
			d("update:modelValue", t), d("change", t), De();
		}
		function he(e) {
			let t = new Date(b.value.getFullYear(), e, 1);
			d("update:modelValue", I(t)), d("change", I(t)), De();
		}
		function ge() {
			let e = G.value ? new Date(G.value) : new Date(b.value);
			e.setHours(O.value, k.value, A.value);
			let t = R(e);
			d("update:modelValue", t), d("change", t), De();
		}
		function _e() {
			let e = /* @__PURE__ */ new Date();
			u.type === "datetime" ? (O.value = e.getHours(), k.value = e.getMinutes(), A.value = e.getSeconds(), b.value = new Date(e), _(xe)) : u.type === "month" ? b.value = new Date(e.getFullYear(), e.getMonth(), 1) : (b.value = new Date(e), me(e));
		}
		function ve() {
			d("update:modelValue", null), d("change", null), S.value = null, w.value = null, T.value = !1, O.value = 0, k.value = 0, A.value = 0;
		}
		function ye(e) {
			e.stopPropagation(), ve();
		}
		function be(e) {
			let t = e.value();
			if (d("shortcutClick", {
				label: e.label,
				value: t
			}), Array.isArray(t)) {
				let e = [F(t[0]), F(t[1])];
				d("update:modelValue", e), d("change", e), S.value = t[0], w.value = t[1], b.value = new Date(t[0]), x.value = new Date(t[1]);
			} else u.type === "datetime" ? (O.value = t.getHours(), k.value = t.getMinutes(), A.value = t.getSeconds(), d("update:modelValue", R(t))) : u.type === "month" ? d("update:modelValue", I(t)) : d("update:modelValue", F(t)), d("change", u.modelValue);
			De();
		}
		function xe() {
			let e = [
				O.value,
				k.value,
				A.value
			];
			N.value.forEach((t, n) => {
				if (t) {
					let r = t.querySelector(`[data-val="${e[n]}"]`);
					r && (t.scrollTop = r.offsetTop - t.clientHeight / 2 + r.clientHeight / 2);
				}
			});
		}
		let Se = E(!1), Ce = E(!1);
		function we() {
			g.value = "date", Se.value = !0, setTimeout(() => {
				Se.value = !1;
			}, 600);
		}
		function Te() {
			_(xe), Ce.value = !0, setTimeout(() => {
				Ce.value = !1;
			}, 600);
		}
		function Ee() {
			if (!u.disabled) {
				if (m.value = !m.value, m.value) {
					g.value = u.type === "month" ? "month" : "date";
					let e = G.value ?? K.value;
					e ? (b.value = new Date(e), x.value = new Date(e.getFullYear(), e.getMonth() + 1, 1)) : (b.value = /* @__PURE__ */ new Date(), x.value = new Date((/* @__PURE__ */ new Date()).getFullYear(), (/* @__PURE__ */ new Date()).getMonth() + 1, 1));
					let t = ee.value;
					t && (O.value = t.h, k.value = t.m, A.value = t.s), _(() => {
						Oe(), u.type === "datetime" && xe();
					}), d("visibleChange", !0);
				} else d("visibleChange", !1);
			}
		}
		function De() {
			m.value && (m.value = !1, T.value = !1, d("visibleChange", !1));
		}
		Xe(p, De);
		function Oe() {
			let e = p.value;
			if (!e) return;
			let t = e.getBoundingClientRect(), n = u.type === "datetime" ? 480 : 380, r = window.innerHeight - t.bottom, i = r < n && t.top > r;
			h.value = {
				top: i ? `${t.top - 8}px` : `${t.bottom + 6}px`,
				left: `${t.left}px`,
				transform: i ? "translateY(-100%)" : "none"
			};
		}
		function ke(e) {
			u.disabled || (e.key === "Escape" && m.value && (e.preventDefault(), De()), (e.key === "Enter" || e.key === " ") && !m.value && (e.preventDefault(), Ee()));
		}
		let Ae = Array.from({ length: 24 }, (e, t) => t), je = Array.from({ length: 60 }, (e, t) => t), Me = Array.from({ length: 60 }, (e, t) => t);
		return (i, a) => (C(), c("div", {
			ref_key: "wrapperRef",
			ref: p,
			class: v(["fp-datepicker", [`fp-datepicker--${e.type}`, {
				"fp-datepicker--open": m.value,
				"fp-datepicker--disabled": e.disabled
			}]])
		}, [e.type === "daterange" ? (C(), c("div", {
			key: 0,
			class: "fp-datepicker__trigger fp-datepicker__trigger--range",
			role: "combobox",
			"aria-expanded": m.value,
			tabindex: "0",
			onClick: a[0] ||= (e) => Ee(),
			onKeydown: ke
		}, [
			l("span", { class: v(Y.value ? "fp-datepicker__value" : "fp-datepicker__placeholder") }, j(Y.value || e.startPlaceholder), 3),
			a[14] ||= l("span", { class: "fp-datepicker__range-sep" }, "~", -1),
			l("span", { class: v(te.value ? "fp-datepicker__value" : "fp-datepicker__placeholder") }, j(te.value || e.endPlaceholder), 3),
			e.clearable && Y.value && !e.disabled ? (C(), c("button", {
				key: 0,
				type: "button",
				class: "fp-datepicker__clear",
				"aria-label": "清除",
				onClick: ye
			}, " × ")) : s("", !0),
			a[15] ||= l("span", { class: "fp-datepicker__icon" }, "📅", -1)
		], 40, Tt)) : (C(), c("div", {
			key: 1,
			class: "fp-datepicker__trigger",
			role: "combobox",
			"aria-expanded": m.value,
			tabindex: "0",
			onClick: a[1] ||= (e) => Ee(),
			onKeydown: ke
		}, [
			J.value ? (C(), c("span", Dt, j(J.value), 1)) : (C(), c("span", Ot, j(e.placeholder), 1)),
			e.clearable && J.value && !e.disabled ? (C(), c("button", {
				key: 2,
				type: "button",
				class: "fp-datepicker__clear",
				"aria-label": "清除",
				onClick: ye
			}, " × ")) : s("", !0),
			a[16] ||= l("span", { class: "fp-datepicker__icon" }, "📅", -1)
		], 40, Et)), (C(), o(n, { to: "body" }, [f(r, { name: "dp-dd" }, {
			default: V(() => [m.value ? (C(), c("div", {
				key: 0,
				class: v(["fp-datepicker__panel", [`fp-datepicker__panel--${e.type}`, { "fp-datepicker__panel--shortcuts": e.shortcuts.length > 0 }]]),
				style: y(h.value),
				role: "dialog",
				"aria-label": "日期选择",
				onMousedown: a[13] ||= W(() => {}, ["stop"])
			}, [e.shortcuts.length ? (C(), c("div", kt, [(C(!0), c(t, null, D(e.shortcuts, (e, t) => (C(), c("button", {
				key: t,
				type: "button",
				class: "fp-datepicker__shortcut",
				onClick: (t) => be(e)
			}, j(e.label), 9, At))), 128))])) : s("", !0), l("div", jt, [e.type === "daterange" ? (C(), c(t, { key: 0 }, [l("div", Mt, [
				l("div", Nt, [
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "上一年",
						onClick: a[2] ||= (e) => fe(1)
					}, " « "),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "上个月",
						onClick: a[3] ||= (e) => ue(1)
					}, " ‹ "),
					l("span", Pt, j(b.value.getFullYear()) + " 年 " + j(b.value.getMonth() + 1) + " 月", 1),
					a[17] ||= l("span", { style: { width: "56px" } }, null, -1)
				]),
				l("div", Ft, [(C(), c(t, null, D(ae, (e) => l("span", {
					key: e,
					class: "fp-datepicker__weekday"
				}, j(e), 1)), 64))]),
				l("div", It, [(C(!0), c(t, null, D(re.value, (e, t) => (C(), c("button", {
					key: t,
					type: "button",
					class: v(["fp-datepicker__day", {
						"fp-datepicker__day--out": !e.inMonth,
						"fp-datepicker__day--today": H(e.date, M(U)),
						"fp-datepicker__day--in-range": se(e.date),
						"fp-datepicker__day--range-start": ce(e.date),
						"fp-datepicker__day--range-end": le(e.date)
					}]),
					onClick: (t) => me(e.date)
				}, j(e.date.getDate()), 11, Lt))), 128))])
			]), l("div", Rt, [
				l("div", zt, [
					a[18] ||= l("span", { style: { width: "56px" } }, null, -1),
					l("span", Bt, j(x.value.getFullYear()) + " 年 " + j(x.value.getMonth() + 1) + " 月", 1),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "下个月",
						onClick: a[4] ||= (e) => de(2)
					}, " › "),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "下一年",
						onClick: a[5] ||= (e) => pe(2)
					}, " » ")
				]),
				l("div", Vt, [(C(), c(t, null, D(ae, (e) => l("span", {
					key: e,
					class: "fp-datepicker__weekday"
				}, j(e), 1)), 64))]),
				l("div", Ht, [(C(!0), c(t, null, D(ie.value, (e, t) => (C(), c("button", {
					key: t,
					type: "button",
					class: v(["fp-datepicker__day", {
						"fp-datepicker__day--out": !e.inMonth,
						"fp-datepicker__day--today": H(e.date, M(U)),
						"fp-datepicker__day--in-range": se(e.date),
						"fp-datepicker__day--range-start": ce(e.date),
						"fp-datepicker__day--range-end": le(e.date)
					}]),
					onClick: (t) => me(e.date)
				}, j(e.date.getDate()), 11, Ut))), 128))])
			])], 64)) : e.type === "month" || g.value === "month" ? (C(), c(t, { key: 1 }, [l("div", Wt, [
				l("button", {
					type: "button",
					class: "fp-datepicker__nav",
					"aria-label": "上一年",
					onClick: a[6] ||= (e) => fe()
				}, " ‹ "),
				l("span", Gt, j(b.value.getFullYear()) + " 年", 1),
				l("button", {
					type: "button",
					class: "fp-datepicker__nav",
					"aria-label": "下一年",
					onClick: a[7] ||= (e) => pe()
				}, " › ")
			]), l("div", Kt, [(C(), c(t, null, D(oe, (e, t) => l("button", {
				key: e,
				type: "button",
				class: v(["fp-datepicker__month", { "fp-datepicker__month--selected": K.value && K.value.getFullYear() === b.value.getFullYear() && K.value.getMonth() === t }]),
				onClick: (e) => he(t)
			}, j(e), 11, qt)), 64))])], 64)) : (C(), c(t, { key: 2 }, [e.type === "datetime" ? (C(), c("div", Jt, [l("span", {
				class: v(["fp-datetime__preview-date", { "fp-datetime__preview--focus": Se.value }]),
				onClick: we
			}, j(X.value), 3), l("span", {
				class: v(["fp-datetime__preview-time", { "fp-datetime__preview--focus": Ce.value }]),
				onClick: Te
			}, j(ne.value), 3)])) : s("", !0), l("div", { class: v({ "fp-datetime__row": e.type === "datetime" }) }, [l("div", { class: v(["fp-datetime__calendar", { "fp-datetime__calendar--focus": Se.value }]) }, [
				l("div", Yt, [
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "上一年",
						onClick: a[8] ||= (e) => fe()
					}, " « "),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "上个月",
						onClick: a[9] ||= (e) => ue()
					}, " ‹ "),
					l("span", {
						class: "fp-datepicker__title",
						style: { cursor: "pointer" },
						onClick: a[10] ||= (e) => g.value = "month"
					}, j(b.value.getFullYear()) + " 年 " + j(b.value.getMonth() + 1) + " 月 ", 1),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "下个月",
						onClick: a[11] ||= (e) => de()
					}, " › "),
					l("button", {
						type: "button",
						class: "fp-datepicker__nav",
						"aria-label": "下一年",
						onClick: a[12] ||= (e) => pe()
					}, " » ")
				]),
				l("div", Xt, [(C(), c(t, null, D(ae, (e) => l("span", {
					key: e,
					class: "fp-datepicker__weekday"
				}, j(e), 1)), 64))]),
				l("div", Zt, [(C(!0), c(t, null, D(re.value, (e, t) => (C(), c("button", {
					key: t,
					type: "button",
					class: v(["fp-datepicker__day", {
						"fp-datepicker__day--out": !e.inMonth,
						"fp-datepicker__day--today": H(e.date, M(U)),
						"fp-datepicker__day--selected": G.value && H(e.date, G.value)
					}]),
					onClick: (t) => me(e.date)
				}, j(e.date.getDate()), 11, Qt))), 128))])
			], 2), e.type === "datetime" ? (C(), c("div", {
				key: 0,
				class: v(["fp-datetime__time", { "fp-datetime__time--focus": Ce.value }])
			}, [
				l("div", $t, [a[19] ||= l("div", { class: "fp-datetime__time-label" }, " 时 ", -1), l("div", en, [(C(!0), c(t, null, D(M(Ae), (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-datetime__time-item", { "fp-datetime__time-item--active": O.value === e }]),
					"data-val": e,
					onClick: (t) => O.value = e
				}, j(P(e)), 11, tn))), 128))], 512)]),
				l("div", nn, [a[20] ||= l("div", { class: "fp-datetime__time-label" }, " 分 ", -1), l("div", rn, [(C(!0), c(t, null, D(M(je), (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-datetime__time-item", { "fp-datetime__time-item--active": k.value === e }]),
					"data-val": e,
					onClick: (t) => k.value = e
				}, j(P(e)), 11, an))), 128))], 512)]),
				l("div", on, [a[21] ||= l("div", { class: "fp-datetime__time-label" }, " 秒 ", -1), l("div", sn, [(C(!0), c(t, null, D(M(Me), (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-datetime__time-item", { "fp-datetime__time-item--active": A.value === e }]),
					"data-val": e,
					onClick: (t) => A.value = e
				}, j(P(e)), 11, cn))), 128))], 512)])
			], 2)) : s("", !0)], 2)], 64)), e.type === "daterange" ? s("", !0) : (C(), c("div", ln, [
				l("button", {
					type: "button",
					class: "fp-datepicker__btn fp-datepicker__btn--ghost",
					onClick: ve
				}, " 清除 "),
				l("button", {
					type: "button",
					class: "fp-datepicker__btn fp-datepicker__btn--ghost",
					onClick: _e
				}, " 此刻 "),
				e.type === "datetime" ? (C(), c("button", {
					key: 0,
					type: "button",
					class: "fp-datepicker__btn fp-datepicker__btn--primary",
					onClick: ge
				}, " 确认 ")) : s("", !0)
			]))])], 38)) : s("", !0)]),
			_: 1
		})]))], 2));
	}
}), [["__scopeId", "data-v-299f17e2"]]), dn = {
	key: 0,
	class: "fp-descriptions__header"
}, fn = {
	key: 0,
	class: "fp-descriptions__title"
}, pn = {
	key: 1,
	class: "fp-descriptions__extra"
}, mn = {
	key: 0,
	class: "fp-descriptions__colon"
}, hn = { class: "fp-descriptions__value" }, gn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpDescriptions",
	props: {
		title: { default: "" },
		items: {},
		column: { default: 3 },
		bordered: {
			type: Boolean,
			default: !1
		},
		labelWidth: { default: "" },
		labelAlign: { default: "right" },
		size: { default: "md" },
		colon: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		return (n, r) => (C(), c("div", { class: v(["fp-descriptions", [`fp-descriptions--${e.size}`, `fp-descriptions--align-${e.labelAlign}`]]) }, [e.title || n.$slots.extra ? (C(), c("div", dn, [e.title ? (C(), c("div", fn, j(e.title), 1)) : s("", !0), n.$slots.extra ? (C(), c("div", pn, [O(n.$slots, "extra", {}, void 0, !0)])) : s("", !0)])) : s("", !0), l("div", {
			class: v(["fp-descriptions__table", { "fp-descriptions__table--bordered": e.bordered }]),
			style: y({ gridTemplateColumns: `repeat(${e.column}, 1fr)` })
		}, [(C(!0), c(t, null, D(e.items, (t, r) => (C(), c("div", {
			key: r,
			class: "fp-descriptions__row",
			style: y({ gridColumn: `span ${t.span ?? 1}` })
		}, [l("div", {
			class: "fp-descriptions__label",
			style: y({ width: e.labelWidth || void 0 })
		}, [O(n.$slots, "label", {
			item: t,
			index: r
		}, () => [d(j(t.label), 1), e.colon ? (C(), c("span", mn, "：")) : s("", !0)], !0)], 4), l("div", hn, [O(n.$slots, "content", {
			item: t,
			index: r
		}, () => [d(j(t.value), 1)], !0)])], 4))), 128))], 6)], 2));
	}
}), [["__scopeId", "data-v-fa490755"]]), _n = {
	key: 0,
	class: "fp-divider__text"
}, vn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpDivider",
	props: {
		direction: { default: "horizontal" },
		contentPosition: { default: "center" },
		dashed: {
			type: Boolean,
			default: !1
		},
		borderColor: {},
		margin: {}
	},
	setup(e) {
		let t = e, n = a(() => {
			let e = {};
			return t.borderColor && (e.borderColor = t.borderColor), t.margin !== void 0 && (e.margin = typeof t.margin == "number" ? t.direction === "vertical" ? `0 ${t.margin}px` : `${t.margin}px 0` : t.margin), e;
		});
		return (t, r) => (C(), c("div", {
			class: v(["fp-divider", [
				`fp-divider--${e.direction}`,
				`fp-divider--${e.contentPosition}`,
				{ "fp-divider--dashed": e.dashed }
			]]),
			role: "separator",
			style: y(n.value)
		}, [t.$slots.default ? (C(), c("span", _n, [O(t.$slots, "default", {}, void 0, !0)])) : s("", !0)], 6));
	}
}), [["__scopeId", "data-v-83820d0c"]]), yn = [
	"a[href]",
	"button:not([disabled])",
	"input:not([disabled])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	"[tabindex]:not([tabindex=\"-1\"])"
].join(",");
function bn(e, t) {
	let n = null;
	function r() {
		return e.value ? Array.from(e.value.querySelectorAll(yn)).filter((e) => e.offsetParent !== null || e === document.activeElement) : [];
	}
	function i(t) {
		if (t.key !== "Tab") return;
		let n = r();
		if (n.length === 0) {
			t.preventDefault();
			return;
		}
		let i = n[0], a = n[n.length - 1], o = document.activeElement;
		t.shiftKey ? (o === i || !e.value?.contains(o)) && (t.preventDefault(), a.focus()) : o === a && (t.preventDefault(), i.focus());
	}
	function a() {
		n = document.activeElement;
		let t = r();
		t.length > 0 ? t[0].focus() : e.value?.focus(), document.addEventListener("keydown", i);
	}
	function o() {
		document.removeEventListener("keydown", i), n?.focus?.(), n = null;
	}
	return z(t, (e) => {
		e ? requestAnimationFrame(() => a()) : o();
	}), {
		activate: a,
		deactivate: o
	};
}
//#endregion
//#region src/components/fp/FpDrawer.vue?vue&type=script&setup=true&lang.ts
var xn = ["aria-label"], Sn = {
	key: 0,
	class: "fp-drawer__header"
}, Cn = {
	key: 1,
	class: "fp-drawer__header"
}, wn = {
	key: 0,
	class: "fp-drawer__title"
}, Tn = { class: "fp-drawer__body" }, En = {
	key: 2,
	class: "fp-drawer__footer"
}, Dn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpDrawer",
	props: {
		visible: {
			type: Boolean,
			default: !1
		},
		title: { default: "" },
		placement: { default: "right" },
		width: { default: 320 },
		height: { default: 320 },
		minWidth: { default: 240 },
		minHeight: { default: 200 },
		overlay: {
			type: Boolean,
			default: !0
		},
		closeOnOverlayClick: {
			type: Boolean,
			default: !0
		},
		closeOnEsc: {
			type: Boolean,
			default: !0
		},
		resizable: {
			type: Boolean,
			default: !1
		},
		beforeClose: {}
	},
	emits: [
		"update:visible",
		"open",
		"close",
		"closed",
		"resize"
	],
	setup(e, { emit: t }) {
		let i = e, u = t, d = E(null), p = E(i.visible);
		B(() => {
			p.value = i.visible;
		}), bn(d, p);
		let m = E(null), h = E(null), g = a(() => i.placement === "left" || i.placement === "right"), _ = a(() => {
			let e = m.value ?? (typeof i.width == "number" ? i.width : parseFloat(i.width) || 320), t = h.value ?? (typeof i.height == "number" ? i.height : parseFloat(i.height) || 320);
			return g.value ? {
				width: `${e}px`,
				height: "100%"
			} : {
				height: `${t}px`,
				width: "100%"
			};
		}), x = E(!1), S = 0, w = 0;
		function T(e) {
			i.resizable && (e.preventDefault(), x.value = !0, S = g.value ? e.clientX : e.clientY, w = g.value ? m.value ?? (typeof i.width == "number" ? i.width : 320) : h.value ?? (typeof i.height == "number" ? i.height : 320), document.addEventListener("mousemove", D), document.addEventListener("mouseup", k), document.body.style.userSelect = "none", document.body.style.cursor = g.value ? "ew-resize" : "ns-resize");
		}
		function D(e) {
			if (!x.value) return;
			let t = g.value ? i.placement === "right" ? S - e.clientX : e.clientX - S : i.placement === "bottom" ? S - e.clientY : e.clientY - S, n = Math.max(g.value ? i.minWidth : i.minHeight, w + t);
			g.value ? m.value = n : h.value = n, u("resize", {
				width: m.value ?? (typeof i.width == "number" ? i.width : 320),
				height: h.value ?? (typeof i.height == "number" ? i.height : 320)
			});
		}
		function k() {
			x.value = !1, document.removeEventListener("mousemove", D), document.removeEventListener("mouseup", k), document.body.style.userSelect = "", document.body.style.cursor = "";
		}
		function A() {
			u("update:visible", !1), u("close");
		}
		function M() {
			i.beforeClose ? i.beforeClose((e) => {
				e && A();
			}) : A();
		}
		function N() {
			u("closed");
		}
		function P() {
			i.closeOnOverlayClick && M();
		}
		function F(e) {
			e.key === "Escape" && i.closeOnEsc && i.visible && M();
		}
		return B(() => {
			typeof document < "u" && (document.body.style.overflow = i.visible ? "hidden" : "");
		}), typeof window < "u" && window.addEventListener("keydown", F), b(() => {
			typeof window < "u" && window.removeEventListener("keydown", F), typeof document < "u" && (document.body.style.overflow = "", document.removeEventListener("mousemove", D), document.removeEventListener("mouseup", k));
		}), (t, i) => (C(), o(n, { to: "body" }, [f(r, { name: "drawer-fade" }, {
			default: V(() => [e.visible && e.overlay ? (C(), c("div", {
				key: 0,
				class: "fp-drawer__overlay",
				onClick: P
			})) : s("", !0)]),
			_: 1
		}), f(r, {
			name: `drawer-slide-${e.placement}`,
			onAfterLeave: N
		}, {
			default: V(() => [e.visible ? (C(), c("div", {
				key: 0,
				ref_key: "drawerRef",
				ref: d,
				class: v(["fp-drawer", [`fp-drawer--${e.placement}`, { "fp-drawer--resizing": x.value }]]),
				style: y(_.value),
				role: "dialog",
				"aria-modal": "true",
				"aria-label": e.title || "抽屉",
				tabindex: "-1"
			}, [
				t.$slots.header ? (C(), c("div", Sn, [O(t.$slots, "header", {}, void 0, !0)])) : (C(), c("div", Cn, [e.title ? (C(), c("span", wn, j(e.title), 1)) : s("", !0), l("button", {
					class: "fp-drawer__close",
					"aria-label": "关闭",
					onClick: M
				}, " ✕ ")])),
				l("div", Tn, [O(t.$slots, "default", {}, void 0, !0)]),
				t.$slots.footer ? (C(), c("div", En, [O(t.$slots, "footer", {}, void 0, !0)])) : s("", !0),
				e.resizable ? (C(), c("div", {
					key: 3,
					class: v(["fp-drawer__resize-handle", `fp-drawer__resize-handle--${e.placement}`]),
					onMousedown: T
				}, null, 34)) : s("", !0)
			], 14, xn)) : s("", !0)]),
			_: 3
		}, 8, ["name"])]));
	}
}), [["__scopeId", "data-v-cd9abb9d"]]), On = ["aria-label"], kn = ["aria-expanded"], An = {
	key: 0,
	class: "fp-dropdown__divider",
	role: "separator"
}, jn = [
	"aria-disabled",
	"disabled",
	"onClick"
], Mn = {
	key: 0,
	class: "fp-dropdown__item-icon"
}, Nn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpDropdown",
	props: {
		items: { default: () => [] },
		trigger: { default: "hover" },
		label: { default: "选择操作" },
		icon: {
			type: Boolean,
			default: !1
		},
		visible: {
			type: Boolean,
			default: !1
		},
		placement: { default: "bottom-start" }
	},
	emits: [
		"select",
		"command",
		"update:visible",
		"visibleChange"
	],
	setup(e, { emit: n }) {
		let i = e, o = n, u = E(i.visible);
		z(() => i.visible, (e) => p(e));
		function p(e) {
			u.value !== e && (u.value = e, o("update:visible", e), o("visibleChange", e));
		}
		function m() {
			p(!u.value);
		}
		function h() {
			p(!1);
		}
		function g() {
			i.trigger === "click" && m();
		}
		function _() {
			i.trigger === "hover" && p(!0);
		}
		function y() {
			i.trigger === "hover" && p(!1);
		}
		function S(e) {
			return e.command === void 0 ? e.value ?? "" : e.command;
		}
		function w(e) {
			if (e.disabled || e.divider) return;
			h();
			let t = S(e);
			o("select", e.value ?? ""), o("command", t);
		}
		function T(e) {
			u.value && i.trigger === "click" && (e.target.closest(".fp-dropdown") || h());
		}
		let k = a(() => {
			let e = i.placement;
			return e.endsWith("-end") ? "fp-dropdown__menu--end" : e === "bottom" || e === "top" ? "fp-dropdown__menu--center" : "fp-dropdown__menu--start";
		});
		return x(() => document.addEventListener("click", T)), b(() => document.removeEventListener("click", T)), (n, i) => (C(), c("div", {
			class: "fp-dropdown",
			role: "menubar",
			"aria-label": e.label,
			onMouseenter: _,
			onMouseleave: y
		}, [l("button", {
			type: "button",
			class: "fp-dropdown__trigger",
			"aria-haspopup": "menu",
			"aria-expanded": u.value,
			onClick: g
		}, [O(n.$slots, "trigger", {}, () => [d(j(e.icon ? "▼ " : "") + j(e.label), 1)], !0)], 8, kn), f(r, { name: "dd" }, {
			default: V(() => [u.value ? (C(), c("div", {
				key: 0,
				class: v(["fp-dropdown__menu", k.value]),
				role: "menu",
				onMousedown: i[0] ||= W(() => {}, ["stop"])
			}, [O(n.$slots, "dropdown", {}, () => [(C(!0), c(t, null, D(e.items, (e, n) => (C(), c(t, { key: n }, [e.divider ? (C(), c("div", An)) : (C(), c("button", {
				key: 1,
				type: "button",
				class: v(["fp-dropdown__item", {
					"fp-dropdown__item--danger": e.danger,
					"fp-dropdown__item--disabled": e.disabled
				}]),
				role: "menuitem",
				"aria-disabled": e.disabled || void 0,
				disabled: e.disabled,
				onClick: (t) => w(e)
			}, [e.icon ? (C(), c("span", Mn, j(e.icon), 1)) : s("", !0), d(" " + j(e.label), 1)], 10, jn))], 64))), 128))], !0)], 34)) : s("", !0)]),
			_: 3
		})], 40, On));
	}
}), [["__scopeId", "data-v-bf7e6941"]]), Pn = { class: "fp-empty" }, Fn = ["src", "alt"], In = {
	key: 1,
	viewBox: "0 0 64 64",
	fill: "none",
	xmlns: "http://www.w3.org/2000/svg"
}, Ln = {
	key: 0,
	class: "fp-empty__description"
}, Rn = {
	key: 1,
	class: "fp-empty__footer"
}, zn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpEmpty",
	props: {
		description: { default: "暂无数据" },
		imageSize: { default: 80 },
		image: { default: "" }
	},
	setup(e) {
		return (t, n) => (C(), c("div", Pn, [
			l("div", {
				class: "fp-empty__image",
				style: y({
					width: `${e.imageSize}px`,
					height: `${e.imageSize}px`
				})
			}, [O(t.$slots, "image", {}, () => [e.image ? (C(), c("img", {
				key: 0,
				src: e.image,
				class: "fp-empty__image-img",
				alt: e.description
			}, null, 8, Fn)) : (C(), c("svg", In, [...n[0] ||= [
				l("rect", {
					x: "8",
					y: "12",
					width: "48",
					height: "40",
					rx: "6",
					stroke: "var(--color-border)",
					"stroke-width": "2"
				}, null, -1),
				l("path", {
					d: "M8 24h48",
					stroke: "var(--color-border)",
					"stroke-width": "2"
				}, null, -1),
				l("circle", {
					cx: "20",
					cy: "18",
					r: "2",
					fill: "var(--color-border)"
				}, null, -1),
				l("path", {
					d: "M20 40l8-8 6 6 6-8 8 10",
					stroke: "var(--color-border)",
					"stroke-width": "2",
					"stroke-linecap": "round",
					"stroke-linejoin": "round"
				}, null, -1)
			]]))], !0)], 4),
			e.description || t.$slots.default ? (C(), c("p", Ln, [O(t.$slots, "default", {}, () => [d(j(e.description), 1)], !0)])) : s("", !0),
			t.$slots.footer ? (C(), c("div", Rn, [O(t.$slots, "footer", {}, void 0, !0)])) : s("", !0)
		]));
	}
}), [["__scopeId", "data-v-5d3fd09f"]]), Bn = ["data-invalid", "data-disabled"], Vn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpField",
	props: {
		invalid: {
			type: Boolean,
			default: !1
		},
		disabled: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		let t = e, n = P();
		return w(Ze, {
			invalid: a(() => t.invalid),
			disabled: a(() => t.disabled),
			controlId: E(null),
			hasDescription: E(!1),
			hasError: E(!1),
			descId: `fp-field-${n}-desc`,
			errId: `fp-field-${n}-err`
		}), (e, n) => (C(), c("div", {
			class: "fp-field",
			"data-invalid": t.invalid || void 0,
			"data-disabled": t.disabled || void 0
		}, [O(e.$slots, "default", {
			invalid: t.invalid,
			disabled: t.disabled
		})], 8, Bn));
	}
}), [["__scopeId", "data-v-10f83cd3"]]), Hn = ["id"], Un = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpFieldDescription",
	props: { id: {} },
	setup(e) {
		let t = e, n = h(Ze, null);
		return x(() => {
			n && (n.hasDescription.value = !0);
		}), b(() => {
			n && (n.hasDescription.value = !1);
		}), (e, r) => (C(), c("p", {
			id: t.id || M(n)?.descId,
			class: "fp-field-description"
		}, [O(e.$slots, "default", {}, void 0, !0)], 8, Hn));
	}
}), [["__scopeId", "data-v-6299cd98"]]), Wn = ["id"], Gn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpFieldError",
	props: { message: {} },
	setup(e) {
		let t = e, n = h(Ze, null), r = I(), i = a(() => !!(t.message || r.default));
		return z(i, (e) => {
			n && (n.hasError.value = e);
		}, { immediate: !0 }), (t, r) => i.value ? (C(), c("p", {
			key: 0,
			id: M(n)?.errId,
			class: "fp-field-error",
			role: "alert"
		}, [O(t.$slots, "default", {}, () => [d(j(e.message), 1)], !0)], 8, Wn)) : s("", !0);
	}
}), [["__scopeId", "data-v-4ad6b39b"]]), Kn = {}, qn = {
	class: "fp-field-group",
	role: "group"
};
function Jn(e, t) {
	return C(), c("div", qn, [O(e.$slots, "default", {}, void 0, !0)]);
}
var Yn = /*#__PURE__*/ Y(Kn, [["render", Jn], ["__scopeId", "data-v-85f757bc"]]), Xn = ["for"], Zn = {
	key: 0,
	class: "fp-field-label__asterisk",
	"aria-hidden": "true"
}, Qn = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpFieldLabel",
	props: {
		for: {},
		required: { type: Boolean }
	},
	setup(e) {
		let t = e, n = h(Ze, null), r = a(() => t.for || n?.controlId.value || void 0), i = a(() => n?.invalid.value ?? !1);
		return (t, n) => (C(), c("label", {
			class: v(["fp-field-label", { "fp-field-label--invalid": i.value }]),
			for: r.value
		}, [e.required ? (C(), c("span", Zn, "*")) : s("", !0), O(t.$slots, "default", {}, void 0, !0)], 10, Xn));
	}
}), [["__scopeId", "data-v-18f954a5"]]);
//#endregion
//#region src/composables/useInView.ts
function $n(e, t = {}) {
	let n = E(!1), r = null, i = null;
	function a(e) {
		r && e && e !== i && (r.observe(e), i = e);
	}
	function o(e) {
		r && e && e === i && (r.unobserve(e), i = null);
	}
	return x(() => {
		if (typeof IntersectionObserver > "u") {
			n.value = !0;
			return;
		}
		r = new IntersectionObserver((e) => {
			if (!r) return;
			let i = e[0];
			n.value = i.isIntersecting, i.isIntersecting && t.once && (r.disconnect(), r = null);
		}, {
			threshold: t.threshold ?? .15,
			rootMargin: t.rootMargin,
			root: t.root ?? null
		}), a(e.value);
	}), z(e, (e, t) => {
		o(t), a(e);
	}), b(() => {
		r?.disconnect(), r = null;
	}), { inView: n };
}
function er() {
	return typeof window < "u" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
//#endregion
//#region src/components/fp/FpFlipWords.vue?vue&type=script&setup=true&lang.ts
var tr = { class: "fp-flip-words" }, nr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpFlipWords",
	props: {
		words: { default: () => [] },
		interval: { default: 3e3 }
	},
	setup(e) {
		let t = e, n = E(0), i;
		function a() {
			o(), !(er() || t.words.length < 2) && (i = setInterval(() => {
				n.value = (n.value + 1) % t.words.length;
			}, t.interval));
		}
		function o() {
			i !== void 0 && (clearInterval(i), i = void 0);
		}
		return z(() => [t.words, t.interval], () => {
			n.value = 0, a();
		}, { immediate: !0 }), b(o), (t, i) => (C(), c("span", tr, [f(r, {
			name: "fp-flip",
			mode: "out-in"
		}, {
			default: V(() => [(C(), c("span", {
				key: n.value,
				class: "fp-flip-words__word"
			}, j(e.words[n.value]), 1))]),
			_: 1
		})]));
	}
}), [["__scopeId", "data-v-5a73f065"]]), rr = Symbol("fp-form"), ir = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpForm",
	props: {
		model: {},
		rules: { default: () => ({}) },
		labelWidth: { default: "auto" },
		labelPosition: { default: "right" },
		labelSuffix: { default: "" },
		inline: {
			type: Boolean,
			default: !1
		},
		disabled: {
			type: Boolean,
			default: !1
		},
		hideLabel: {
			type: Boolean,
			default: !1
		}
	},
	setup(e, { expose: t }) {
		let n = e, r = T(/* @__PURE__ */ new Map());
		function i(e) {
			r.set(e.prop, e);
		}
		function o(e) {
			r.delete(e);
		}
		w(rr, {
			model: n.model,
			rules: n.rules,
			disabled: n.disabled,
			hideLabel: n.hideLabel,
			labelWidth: n.labelWidth,
			labelPosition: n.labelPosition,
			labelSuffix: n.labelSuffix,
			registerItem: i,
			unregisterItem: o
		});
		async function s(e) {
			let t = e ? e.map((e) => r.get(e)).filter((e) => !!e) : Array.from(r.values());
			return (await Promise.all(t.map((e) => e.validate()))).every(Boolean);
		}
		async function l(e) {
			let t = r.get(e);
			return !t || t.validate();
		}
		function u(e) {
			(e ? e.map((e) => r.get(e)).filter((e) => !!e) : Array.from(r.values())).forEach((e) => e.resetField());
		}
		function d(e) {
			(e ? e.map((e) => r.get(e)).filter((e) => !!e) : Array.from(r.values())).forEach((e) => e.clearValidate());
		}
		let f = a(() => n.disabled);
		return t({
			validate: s,
			validateField: l,
			resetFields: u,
			clearValidate: d
		}), (t, n) => (C(), c("form", {
			class: v(["fp-form", [`fp-form--label-${e.labelPosition}`, {
				"fp-form--inline": e.inline,
				"fp-form--disabled": e.disabled
			}]]),
			onSubmit: n[0] ||= W(() => {}, ["prevent"])
		}, [O(t.$slots, "default", { disabled: f.value }, void 0, !0)], 34));
	}
}), [["__scopeId", "data-v-80ad9088"]]), ar = ["for"], or = {
	key: 0,
	class: "fp-form-item__asterisk"
}, sr = {
	key: 1,
	class: "fp-form-item__asterisk fp-form-item__asterisk--right"
}, cr = ["id"], lr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpFormItem",
	props: {
		prop: { default: "" },
		label: { default: "" },
		required: {
			type: Boolean,
			default: !1
		},
		rules: { default: void 0 },
		error: { default: "" },
		hideLabel: {
			type: Boolean,
			default: void 0
		},
		labelWidth: { default: void 0 },
		requiredPosition: { default: "right" }
	},
	setup(e, { expose: t }) {
		let n = e, r = h(rr, null), i = E(""), o = a(() => n.error || i.value), u = P(), f = E(null), p = E(!1), m = E(!1);
		w(Ze, {
			invalid: a(() => !!o.value),
			disabled: a(() => !1),
			controlId: f,
			hasDescription: p,
			hasError: m,
			descId: `fp-form-item-${u}-desc`,
			errId: `fp-form-item-${u}-err`
		}), z(o, (e) => {
			m.value = !!e;
		}, { immediate: !0 });
		let g = a(() => n.required ? !0 : k().some((e) => e.required)), _ = a(() => n.hideLabel === void 0 ? r?.hideLabel ?? !1 : n.hideLabel), S = a(() => n.labelWidth === void 0 ? r?.labelWidth ?? "auto" : n.labelWidth), T = a(() => {
			let e = S.value;
			return e === "auto" ? {} : { width: typeof e == "number" ? `${e}px` : e };
		}), D = a(() => {
			let e = r?.labelSuffix ?? "";
			return n.label + e;
		});
		function k() {
			if (n.rules) return Array.isArray(n.rules) ? n.rules : [n.rules];
			if (r?.rules && n.prop) {
				let e = r.rules[n.prop];
				return e ? Array.isArray(e) ? e : [e] : [];
			}
			return [];
		}
		function A() {
			if (r && n.prop) return r.model[n.prop];
		}
		function N(e, t) {
			if (t.type === "email" && typeof e == "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return t.message || "请输入正确的邮箱地址";
			if (t.type === "url" && typeof e == "string") try {
				new URL(e);
			} catch {
				return t.message || "请输入正确的 URL";
			}
			return null;
		}
		async function F(e) {
			let t = k().filter((t) => !e || !t.trigger || t.trigger === e), n = A();
			for (let e of t) {
				if (e.required && (n == null || n === "" || Array.isArray(n) && n.length === 0)) return i.value = e.message || "此项为必填", !1;
				if (n != null && n !== "" || e.required) {
					if (e.type) {
						let t = N(n, e);
						if (t) return i.value = t, !1;
					}
					if (e.pattern && typeof n == "string" && !e.pattern.test(n)) return i.value = e.message || "格式不正确", !1;
					if (e.min !== void 0) {
						if (typeof n == "string" && n.length < e.min) return i.value = e.message || `最少 ${e.min} 个字符`, !1;
						if (typeof n == "number" && n < e.min) return i.value = e.message || `不能小于 ${e.min}`, !1;
					}
					if (e.max !== void 0) {
						if (typeof n == "string" && n.length > e.max) return i.value = e.message || `最多 ${e.max} 个字符`, !1;
						if (typeof n == "number" && n > e.max) return i.value = e.message || `不能大于 ${e.max}`, !1;
					}
					if (e.validator) {
						let t = await e.validator(n, e);
						if (t === !1) return i.value = e.message || "校验失败", !1;
						if (typeof t == "string") return i.value = t, !1;
					}
				}
			}
			return i.value = "", !0;
		}
		function I() {
			r && n.prop && (r.model[n.prop] = ""), i.value = "";
		}
		function L() {
			i.value = "";
		}
		function R() {
			k().some((e) => !e.trigger || e.trigger === "blur") && F("blur");
		}
		let B = {
			prop: n.prop,
			label: n.label,
			required: g.value,
			error: i.value,
			validate: F,
			resetField: I,
			clearValidate: L
		};
		x(() => {
			r && n.prop && r.registerItem(B);
		}), b(() => {
			r && n.prop && r.unregisterItem(n.prop);
		}), r && z(() => n.prop ? r.model[n.prop] : void 0, () => {
			k().some((e) => e.trigger === "change") && F("change");
		});
		let V = a(() => r?.disabled ?? !1);
		return t({
			validate: F,
			resetField: I,
			clearValidate: L
		}), (t, n) => (C(), c("div", { class: v(["fp-form-item", {
			"fp-form-item--error": o.value,
			"fp-form-item--required": g.value,
			"fp-form-item--no-label": _.value
		}]) }, [e.label && !_.value ? (C(), c("label", {
			key: 0,
			class: "fp-form-item__label",
			style: y(T.value),
			for: f.value || e.prop || void 0
		}, [
			g.value && e.requiredPosition === "left" ? (C(), c("span", or, "*")) : s("", !0),
			O(t.$slots, "label", {}, () => [d(j(D.value), 1)], !0),
			g.value && e.requiredPosition === "right" ? (C(), c("span", sr, "*")) : s("", !0)
		], 12, ar)) : s("", !0), l("div", {
			class: "fp-form-item__content",
			onFocusout: R
		}, [O(t.$slots, "default", { disabled: V.value }, void 0, !0), o.value ? (C(), c("div", {
			key: 0,
			id: `fp-form-item-${M(u)}-err`,
			class: "fp-form-item__error",
			role: "alert"
		}, [O(t.$slots, "error", {}, () => [d(j(o.value), 1)], !0)], 8, cr)) : s("", !0)], 32)], 2));
	}
}), [["__scopeId", "data-v-bdccea1f"]]), ur = ["src", "alt"], dr = {
	key: 0,
	class: "fp-image__placeholder"
}, fr = {
	key: 1,
	class: "fp-image__placeholder fp-image__placeholder--error"
}, pr = ["src", "alt"], mr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpImage",
	props: {
		src: {},
		alt: { default: "" },
		width: { default: "" },
		height: { default: "" },
		preview: {
			type: Boolean,
			default: !0
		},
		fit: { default: "cover" },
		rounded: {
			type: Boolean,
			default: !1
		},
		previewSrcList: { default: () => [] },
		initialIndex: { default: 0 },
		hideOnClickModal: {
			type: Boolean,
			default: !0
		}
	},
	emits: [
		"load",
		"error",
		"switch"
	],
	setup(e, { emit: i }) {
		let u = e, d = i, p = E(!0), m = E(!1), h = E(!1), g = E(0), x = a(() => u.previewSrcList.length > 0 ? u.previewSrcList : [u.src]), S = a(() => x.value[g.value] ?? u.src), w = a(() => x.value.length > 1);
		function T(e) {
			p.value = !1, d("load", e.currentTarget);
		}
		function D(e) {
			p.value = !1, m.value = !0, d("error", e);
		}
		function k() {
			u.preview && !m.value && (g.value = Math.min(Math.max(u.initialIndex, 0), x.value.length - 1), h.value = !0, window.addEventListener("keydown", N));
		}
		function A() {
			h.value = !1;
		}
		function M(e) {
			let t = x.value.length;
			if (t <= 1) return;
			let n = (g.value + e + t) % t;
			g.value = n, d("switch", n);
		}
		function N(e) {
			e.key === "ArrowLeft" ? M(-1) : e.key === "ArrowRight" && M(1);
		}
		function P() {
			u.hideOnClickModal && A();
		}
		return z(h, (e) => {
			e || window.removeEventListener("keydown", N);
		}), b(() => window.removeEventListener("keydown", N)), z(() => u.src, () => {
			p.value = !0, m.value = !1;
		}), _(), (i, a) => (C(), c(t, null, [l("div", {
			class: v(["fp-image", { "fp-image--rounded": e.rounded }]),
			style: y({
				width: typeof e.width == "number" ? `${e.width}px` : e.width,
				height: typeof e.height == "number" ? `${e.height}px` : e.height
			}),
			onClick: k
		}, [l("img", {
			src: e.src,
			alt: e.alt,
			class: v(["fp-image__img", { "fp-image__img--hidden": p.value || m.value }]),
			style: y({ objectFit: e.fit }),
			onLoad: T,
			onError: D
		}, null, 46, ur), p.value ? (C(), c("div", dr, [O(i.$slots, "placeholder", {}, () => [a[4] ||= l("div", { class: "fp-image__spinner" }, null, -1)], !0)])) : m.value ? (C(), c("div", fr, [O(i.$slots, "error", {}, () => [a[5] ||= l("span", null, "🖼️", -1), a[6] ||= l("span", { class: "fp-image__error-text" }, "加载失败", -1)], !0)])) : s("", !0)], 6), (C(), o(n, { to: "body" }, [f(r, { name: "image-preview" }, {
			default: V(() => [h.value ? (C(), c("div", {
				key: 0,
				class: "fp-image__preview",
				onClick: P
			}, [
				l("img", {
					src: S.value,
					alt: e.alt,
					class: "fp-image__preview-img",
					onClick: a[0] ||= W(() => {}, ["stop"])
				}, null, 8, pr),
				w.value ? (C(), c(t, { key: 0 }, [
					l("button", {
						class: "fp-image__preview-arrow fp-image__preview-arrow--prev",
						"aria-label": "上一张",
						onClick: a[1] ||= W((e) => M(-1), ["stop"])
					}, " ‹ "),
					l("button", {
						class: "fp-image__preview-arrow fp-image__preview-arrow--next",
						"aria-label": "下一张",
						onClick: a[2] ||= W((e) => M(1), ["stop"])
					}, " › "),
					l("div", {
						class: "fp-image__preview-indicator",
						onClick: a[3] ||= W(() => {}, ["stop"])
					}, j(g.value + 1) + " / " + j(x.value.length), 1)
				], 64)) : s("", !0),
				l("button", {
					class: "fp-image__preview-close",
					"aria-label": "关闭",
					onClick: W(A, ["stop"])
				}, " ✕ ")
			])) : s("", !0)]),
			_: 1
		})]))], 64));
	}
}), [["__scopeId", "data-v-0dbf1fe7"]]), hr = ["for"], gr = [
	"id",
	"value",
	"rows",
	"placeholder",
	"disabled",
	"readonly",
	"maxlength",
	"aria-invalid",
	"aria-describedby"
], _r = {
	key: 0,
	class: "fp-input__affix",
	"aria-hidden": "true"
}, vr = [
	"id",
	"type",
	"value",
	"placeholder",
	"disabled",
	"readonly",
	"maxlength",
	"aria-invalid",
	"aria-describedby"
], yr = {
	key: 1,
	class: "fp-input__affix",
	"aria-hidden": "true"
}, br = {
	key: 2,
	class: "fp-input__count",
	"aria-live": "polite"
}, xr = ["aria-label"], Sr = {
	key: 0,
	viewBox: "0 0 24 24",
	width: "16",
	height: "16",
	fill: "none",
	stroke: "currentColor",
	"stroke-width": "2",
	"stroke-linecap": "round",
	"stroke-linejoin": "round"
}, Cr = {
	key: 1,
	viewBox: "0 0 24 24",
	width: "16",
	height: "16",
	fill: "none",
	stroke: "currentColor",
	"stroke-width": "2",
	"stroke-linecap": "round",
	"stroke-linejoin": "round"
}, wr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpInput",
	props: {
		modelValue: { default: "" },
		type: { default: "text" },
		size: { default: "md" },
		label: { default: "" },
		help: { default: "" },
		error: {
			type: Boolean,
			default: !1
		},
		errorMessage: { default: "" },
		placeholder: { default: "" },
		textarea: {
			type: Boolean,
			default: !1
		},
		disabled: {
			type: Boolean,
			default: !1
		},
		rows: { default: 3 },
		clearable: {
			type: Boolean,
			default: !1
		},
		showPassword: {
			type: Boolean,
			default: !1
		},
		prefix: { default: "" },
		suffix: { default: "" },
		readonly: {
			type: Boolean,
			default: !1
		},
		maxlength: { default: void 0 },
		showCount: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:modelValue",
		"input",
		"change",
		"focus",
		"blur",
		"clear"
	],
	setup(e, { emit: n }) {
		let r = e, i = n, o = P(), u = `${o}-desc`, { isInvalid: f, isDisabled: p, describedBy: m } = Qe(o, {
			invalid: () => r.error,
			disabled: () => r.disabled,
			helpId: () => r.help || r.errorMessage ? u : void 0
		}), h = E(!1), g = a(() => r.type === "password" && r.showPassword ? h.value ? "text" : "password" : r.type), _ = a(() => String(r.modelValue ?? "")), y = a(() => _.value.length > 0), b = I(), x = a(() => !!b.prefix || !!r.prefix), S = a(() => !!b.suffix || !!r.suffix), w = a(() => !r.textarea && r.clearable && y.value && !p.value && !r.readonly), T = a(() => !r.textarea && r.type === "password" && r.showPassword && !p.value);
		function D(e) {
			let t = e.target.value;
			i("input", t), i("update:modelValue", t);
		}
		function k(e) {
			i("change", e.target.value);
		}
		function A() {
			i("input", ""), i("update:modelValue", ""), i("clear");
		}
		return (n, r) => (C(), c("div", { class: v(["fp-input", [`fp-input--${e.size}`, {
			"fp-input--error": M(f),
			"fp-input--disabled": M(p),
			"fp-input--readonly": e.readonly
		}]]) }, [
			e.label ? (C(), c("label", {
				key: 0,
				class: "fp-input__label",
				for: M(o)
			}, j(e.label), 9, hr)) : s("", !0),
			e.textarea ? (C(), c("textarea", {
				key: 1,
				id: M(o),
				class: "fp-input__field fp-input__field--area",
				value: e.modelValue,
				rows: e.rows,
				placeholder: e.placeholder,
				disabled: M(p),
				readonly: e.readonly,
				maxlength: e.maxlength,
				"aria-invalid": M(f) || void 0,
				"aria-describedby": M(m),
				onInput: D,
				onChange: k,
				onFocus: r[0] ||= (e) => i("focus", e),
				onBlur: r[1] ||= (e) => i("blur", e)
			}, null, 40, gr)) : (C(), c("div", {
				key: 2,
				class: v(["fp-input__wrapper", {
					"fp-input__wrapper--prefix": x.value,
					"fp-input__wrapper--suffix": S.value || w.value || T.value || e.showCount
				}])
			}, [
				x.value ? (C(), c("span", _r, [O(n.$slots, "prefix", {}, () => [d(j(e.prefix), 1)], !0)])) : s("", !0),
				l("input", {
					id: M(o),
					class: "fp-input__field",
					type: g.value,
					value: e.modelValue,
					placeholder: e.placeholder,
					disabled: M(p),
					readonly: e.readonly,
					maxlength: e.maxlength,
					"aria-invalid": M(f) || void 0,
					"aria-describedby": M(m),
					onInput: D,
					onChange: k,
					onFocus: r[2] ||= (e) => i("focus", e),
					onBlur: r[3] ||= (e) => i("blur", e)
				}, null, 40, vr),
				S.value ? (C(), c("span", yr, [O(n.$slots, "suffix", {}, () => [d(j(e.suffix), 1)], !0)])) : s("", !0),
				e.showCount ? (C(), c("span", br, [d(j(_.value.length), 1), e.maxlength ? (C(), c(t, { key: 0 }, [d(" / " + j(e.maxlength), 1)], 64)) : s("", !0)])) : s("", !0),
				w.value ? (C(), c("button", {
					key: 3,
					type: "button",
					class: "fp-input__icon-btn",
					"aria-label": "清除",
					tabindex: "-1",
					onMousedown: r[4] ||= W(() => {}, ["prevent"]),
					onClick: A
				}, [...r[7] ||= [l("svg", {
					viewBox: "0 0 24 24",
					width: "13",
					height: "13",
					fill: "none",
					stroke: "currentColor",
					"stroke-width": "2.5",
					"stroke-linecap": "round"
				}, [l("line", {
					x1: "18",
					y1: "6",
					x2: "6",
					y2: "18"
				}), l("line", {
					x1: "6",
					y1: "6",
					x2: "18",
					y2: "18"
				})], -1)]], 32)) : s("", !0),
				T.value ? (C(), c("button", {
					key: 4,
					type: "button",
					class: "fp-input__icon-btn",
					"aria-label": h.value ? "隐藏密码" : "显示密码",
					tabindex: "-1",
					onMousedown: r[5] ||= W(() => {}, ["prevent"]),
					onClick: r[6] ||= (e) => h.value = !h.value
				}, [h.value ? (C(), c("svg", Sr, [...r[8] ||= [l("path", { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" }, null, -1), l("circle", {
					cx: "12",
					cy: "12",
					r: "3"
				}, null, -1)]])) : (C(), c("svg", Cr, [...r[9] ||= [
					l("path", { d: "M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" }, null, -1),
					l("path", { d: "M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" }, null, -1),
					l("line", {
						x1: "1",
						y1: "1",
						x2: "23",
						y2: "23"
					}, null, -1)
				]]))], 40, xr)) : s("", !0)
			], 2)),
			e.help && !e.error ? (C(), c("span", {
				key: 3,
				id: u,
				class: "fp-input__help"
			}, j(e.help), 1)) : s("", !0),
			e.error && e.errorMessage ? (C(), c("span", {
				key: 4,
				id: u,
				class: "fp-input__error"
			}, j(e.errorMessage), 1)) : s("", !0)
		], 2));
	}
}), [["__scopeId", "data-v-6a984bc9"]]), Tr = {
	key: 0,
	class: "fp-input-group__addon fp-input-group__addon--start"
}, Er = [
	"id",
	"type",
	"value",
	"placeholder",
	"disabled",
	"readonly",
	"maxlength",
	"aria-invalid",
	"aria-describedby"
], Dr = {
	key: 1,
	class: "fp-input-group__addon fp-input-group__addon--end"
}, Or = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpInputGroup",
	props: {
		modelValue: { default: "" },
		type: { default: "text" },
		placeholder: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		readonly: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		clearable: {
			type: Boolean,
			default: !1
		},
		maxlength: { default: void 0 }
	},
	emits: [
		"update:modelValue",
		"input",
		"change",
		"focus",
		"blur",
		"clear",
		"enter"
	],
	setup(e, { emit: t }) {
		let n = e, r = t, i = P(), o = I(), { isInvalid: u, isDisabled: d, describedBy: f } = Qe(i, {
			invalid: () => !1,
			disabled: () => n.disabled
		}), p = a(() => String(n.modelValue ?? "")), m = a(() => n.clearable && p.value.length > 0 && !d.value && !n.readonly);
		function h(e) {
			let t = e.target.value;
			r("input", t), r("update:modelValue", t);
		}
		function g(e) {
			r("change", e.target.value);
		}
		function _() {
			r("input", ""), r("update:modelValue", ""), r("clear");
		}
		return (t, n) => (C(), c("div", { class: v(["fp-input-group", [`fp-input-group--${e.size}`, {
			"fp-input-group--disabled": M(d),
			"fp-input-group--readonly": e.readonly,
			"fp-input-group--invalid": M(u)
		}]]) }, [
			o.prefix ? (C(), c("span", Tr, [O(t.$slots, "prefix", {}, void 0, !0)])) : s("", !0),
			l("input", {
				id: M(i),
				class: "fp-input-group__input",
				type: e.type,
				value: e.modelValue,
				placeholder: e.placeholder,
				disabled: M(d),
				readonly: e.readonly,
				maxlength: e.maxlength,
				"aria-invalid": M(u) || void 0,
				"aria-describedby": M(f),
				onInput: h,
				onChange: g,
				onFocus: n[0] ||= (e) => r("focus", e),
				onBlur: n[1] ||= (e) => r("blur", e),
				onKeydown: n[2] ||= U((e) => r("enter", p.value), ["enter"])
			}, null, 40, Er),
			o.suffix || m.value ? (C(), c("span", Dr, [O(t.$slots, "suffix", {}, void 0, !0), m.value ? (C(), c("button", {
				key: 0,
				type: "button",
				class: "fp-input-group__clear",
				"aria-label": "清除",
				tabindex: "-1",
				onMousedown: n[3] ||= W(() => {}, ["prevent"]),
				onClick: _
			}, [...n[4] ||= [l("svg", {
				viewBox: "0 0 24 24",
				width: "13",
				height: "13",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.5",
				"stroke-linecap": "round"
			}, [l("line", {
				x1: "18",
				y1: "6",
				x2: "6",
				y2: "18"
			}), l("line", {
				x1: "6",
				y1: "6",
				x2: "18",
				y2: "18"
			})], -1)]], 32)) : s("", !0)])) : s("", !0)
		], 2));
	}
}), [["__scopeId", "data-v-2941322f"]]), kr = ["disabled"], Ar = [
	"id",
	"value",
	"placeholder",
	"disabled",
	"readonly",
	"aria-label",
	"aria-invalid",
	"aria-describedby"
], jr = ["disabled"], Mr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpInputNumber",
	props: {
		modelValue: { default: null },
		min: { default: -Infinity },
		max: { default: Infinity },
		step: { default: 1 },
		stepStrictly: {
			type: Boolean,
			default: !1
		},
		precision: { default: void 0 },
		placeholder: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		controls: {
			type: Boolean,
			default: !0
		},
		valueOnClear: { default: null },
		readonly: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:modelValue",
		"change",
		"focus",
		"blur"
	],
	setup(e, { emit: t }) {
		let n = e, r = t, i = E(n.modelValue === null || n.modelValue === void 0 ? "" : String(n.modelValue)), o = P(), { isInvalid: u, isDisabled: d, describedBy: f } = Qe(o), p = a(() => n.disabled || n.readonly || d.value);
		function m(e) {
			if (n.precision !== void 0 && Number.isFinite(e)) {
				let t = 10 ** n.precision;
				return Math.round(e * t) / t;
			}
			return e;
		}
		function h(e) {
			return Math.min(n.max, Math.max(n.min, e));
		}
		function g(e) {
			return n.stepStrictly ? Math.round(e / n.step) * n.step : e;
		}
		function _(e) {
			let t = n.modelValue ?? null, a = e;
			a !== null && Number.isFinite(a) ? (a = m(h(g(a))), i.value = n.precision === void 0 ? String(a) : a.toFixed(n.precision)) : (a = n.valueOnClear, i.value = a == null ? "" : String(a)), r("update:modelValue", a), r("change", a, t);
		}
		function y(e) {
			let t = e.target;
			if (i.value = t.value, t.value === "" || t.value === "-") {
				r("update:modelValue", null);
				return;
			}
			let n = Number(t.value);
			Number.isNaN(n) || r("update:modelValue", n);
		}
		function b(e) {
			if (i.value === "" || i.value === "-") _(null);
			else {
				let e = Number(i.value);
				_(Number.isNaN(e) ? null : e);
			}
			r("blur", e);
		}
		function x(e) {
			r("focus", e);
		}
		function S(e) {
			p.value || _((n.modelValue === null || n.modelValue === void 0 ? 0 : n.modelValue) + e * n.step);
		}
		function w(e) {
			e.key === "ArrowUp" ? (e.preventDefault(), S(1)) : e.key === "ArrowDown" && (e.preventDefault(), S(-1));
		}
		let T = a(() => {
			let e = n.modelValue;
			return e != null && e <= n.min;
		}), D = a(() => {
			let e = n.modelValue;
			return e != null && e >= n.max;
		}), k = a(() => i.value);
		return (t, n) => (C(), c("div", { class: v(["fp-input-number", [`fp-input-number--${e.size}`, {
			"fp-input-number--disabled": p.value,
			"fp-input-number--readonly": e.readonly,
			"fp-input-number--no-controls": !e.controls,
			"fp-input-number--error": M(u)
		}]]) }, [
			e.controls ? (C(), c("button", {
				key: 0,
				type: "button",
				class: "fp-input-number__btn fp-input-number__btn--dec",
				disabled: p.value || T.value,
				"aria-label": "减少",
				onClick: n[0] ||= (e) => S(-1)
			}, [O(t.$slots, "decrement-icon", {}, () => [n[2] ||= l("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 14 14",
				fill: "none"
			}, [l("path", {
				d: "M3 7h8",
				stroke: "currentColor",
				"stroke-width": "1.8",
				"stroke-linecap": "round"
			})], -1)], !0)], 8, kr)) : s("", !0),
			l("input", {
				id: M(o),
				class: "fp-input-number__input",
				type: "text",
				inputmode: "decimal",
				value: k.value,
				placeholder: e.placeholder,
				disabled: p.value,
				readonly: e.readonly,
				"aria-label": e.placeholder || "数字输入",
				"aria-invalid": M(u) || void 0,
				"aria-describedby": M(f),
				onInput: y,
				onBlur: b,
				onFocus: x,
				onKeydown: w
			}, null, 40, Ar),
			e.controls ? (C(), c("button", {
				key: 1,
				type: "button",
				class: "fp-input-number__btn fp-input-number__btn--inc",
				disabled: p.value || D.value,
				"aria-label": "增加",
				onClick: n[1] ||= (e) => S(1)
			}, [O(t.$slots, "increment-icon", {}, () => [n[3] ||= l("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 14 14",
				fill: "none"
			}, [l("path", {
				d: "M7 3v8M3 7h8",
				stroke: "currentColor",
				"stroke-width": "1.8",
				"stroke-linecap": "round"
			})], -1)], !0)], 8, jr)) : s("", !0)
		], 2));
	}
}), [["__scopeId", "data-v-4e1d5736"]]), Nr = ["role"], Pr = [
	"aria-haspopup",
	"aria-expanded",
	"onMouseenter"
], Fr = ["title", "onClick"], Ir = {
	key: 0,
	class: "fp-menu__icon"
}, Lr = {
	key: 1,
	class: "fp-menu__text"
}, Rr = {
	key: 2,
	class: "fp-menu__arrow"
}, zr = {
	key: 0,
	class: "fp-menu__dropdown"
}, Br = ["onClick"], Vr = {
	key: 1,
	class: "fp-menu__dropdown"
}, Hr = ["onClick"], Ur = {
	key: 0,
	class: "fp-menu__submenu"
}, Wr = ["onClick"], Gr = {
	key: 0,
	class: "fp-menu__dropdown"
}, Kr = ["onClick"], qr = "__fp-menu-more__", Jr = 64, Yr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpMenu",
	props: {
		items: {},
		mode: { default: "vertical" },
		activeKey: { default: "" },
		collapse: {
			type: Boolean,
			default: !1
		},
		ellipsis: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:activeKey",
		"select",
		"openChange",
		"open",
		"close"
	],
	setup(e, { emit: n }) {
		let i = e, o = n, u = E(/* @__PURE__ */ new Set()), d = E("");
		function p(e) {
			return i.mode === "horizontal" ? d.value === e : u.value.has(e);
		}
		function m(e) {
			if (u.value.has(e)) return;
			let t = new Set(u.value);
			t.add(e), u.value = t, o("openChange", e, !0), o("open", e);
		}
		function h(e) {
			if (!u.value.has(e)) return;
			let t = new Set(u.value);
			t.delete(e), u.value = t, o("openChange", e, !1), o("close", e);
		}
		function g(e) {
			i.mode === "vertical" && (u.value.has(e) ? h(e) : m(e));
		}
		function y(e) {
			i.mode === "horizontal" && e.children?.length && d.value !== e.key && (d.value = e.key, o("openChange", e.key, !0), o("open", e.key));
		}
		function S() {
			if (i.mode !== "horizontal") return;
			let e = d.value;
			d.value = "", e && e !== qr && (o("openChange", e, !1), o("close", e));
		}
		function w(e) {
			if (!e.disabled) {
				if (e.children?.length) {
					i.mode === "horizontal" ? (d.value = d.value === e.key ? "" : e.key, d.value ? (o("openChange", e.key, !0), o("open", e.key)) : (o("openChange", e.key, !1), o("close", e.key))) : g(e.key);
					return;
				}
				o("update:activeKey", e.key), o("select", e.key), i.mode === "horizontal" && (d.value = "");
			}
		}
		function T(e) {
			e.disabled || (o("update:activeKey", e.key), o("select", e.key), i.mode === "horizontal" && (d.value = ""));
		}
		let O = E(null), k = E(0), A = a(() => k.value ? i.items.slice(0, i.items.length - k.value) : i.items), M = a(() => k.value ? i.items.slice(i.items.length - k.value) : []);
		function N() {
			if (k.value = 0, !i.ellipsis || i.mode !== "horizontal") return;
			let e = O.value;
			if (!e) return;
			let t = e.clientWidth;
			if (!t) return;
			let n = e.querySelectorAll(":scope > .fp-menu__item:not(.fp-menu__item--more) > .fp-menu__label"), r = Jr, a = 0;
			for (let e of Array.from(n)) {
				if (r + e.offsetWidth > t) break;
				r += e.offsetWidth, a++;
			}
			k.value = Math.max(0, i.items.length - a);
		}
		function P() {
			d.value = qr;
		}
		function F() {
			d.value = "";
		}
		return x(() => {
			window.addEventListener("resize", N), _(N);
		}), b(() => {
			window.removeEventListener("resize", N);
		}), (n, i) => (C(), c("ul", {
			ref_key: "rootEl",
			ref: O,
			class: v(["fp-menu", [`fp-menu--${e.mode}`, { "fp-menu--collapsed": e.collapse && e.mode === "vertical" }]]),
			role: e.mode === "horizontal" ? "menubar" : "menu",
			onMouseleave: S
		}, [(C(!0), c(t, null, D(A.value, (n) => (C(), c("li", {
			key: n.key,
			class: v(["fp-menu__item", {
				"fp-menu__item--active": e.activeKey === n.key,
				"fp-menu__item--disabled": n.disabled,
				"fp-menu__item--open": p(n.key),
				"fp-menu__item--has-children": n.children?.length
			}]),
			"aria-haspopup": n.children?.length ? "true" : void 0,
			"aria-expanded": n.children?.length ? p(n.key) : void 0,
			onMouseenter: (e) => y(n)
		}, [
			l("div", {
				class: "fp-menu__label",
				title: e.collapse && e.mode === "vertical" ? n.label : void 0,
				onClick: (e) => w(n)
			}, [
				n.icon ? (C(), c("span", Ir, j(n.icon), 1)) : s("", !0),
				e.collapse && e.mode === "vertical" ? s("", !0) : (C(), c("span", Lr, j(n.label), 1)),
				n.children?.length && !(e.collapse && e.mode === "vertical") ? (C(), c("span", Rr, j(e.mode === "horizontal" ? "▾" : "▸"), 1)) : s("", !0)
			], 8, Fr),
			e.mode === "horizontal" && n.children?.length && p(n.key) ? (C(), c("ul", zr, [(C(!0), c(t, null, D(n.children, (t) => (C(), c("li", {
				key: t.key,
				class: v(["fp-menu__subitem", {
					"fp-menu__item--active": e.activeKey === t.key,
					"fp-menu__item--disabled": t.disabled
				}]),
				onClick: (e) => T(t)
			}, j(t.label), 11, Br))), 128))])) : s("", !0),
			e.mode === "vertical" && e.collapse && n.children?.length && p(n.key) ? (C(), c("ul", Vr, [(C(!0), c(t, null, D(n.children, (t) => (C(), c("li", {
				key: t.key,
				class: v(["fp-menu__subitem", {
					"fp-menu__item--active": e.activeKey === t.key,
					"fp-menu__item--disabled": t.disabled
				}]),
				onClick: (e) => T(t)
			}, j(t.label), 11, Hr))), 128))])) : s("", !0),
			f(r, { name: "fp-menu-collapse" }, {
				default: V(() => [e.mode === "vertical" && n.children?.length && p(n.key) && !e.collapse ? (C(), c("ul", Ur, [(C(!0), c(t, null, D(n.children, (t) => (C(), c("li", {
					key: t.key,
					class: v(["fp-menu__subitem", {
						"fp-menu__item--active": e.activeKey === t.key,
						"fp-menu__item--disabled": t.disabled
					}]),
					onClick: (e) => T(t)
				}, j(t.label), 11, Wr))), 128))])) : s("", !0)]),
				_: 2
			}, 1024)
		], 42, Pr))), 128)), M.value.length ? (C(), c("li", {
			key: 0,
			class: "fp-menu__item fp-menu__item--more",
			onMouseenter: P,
			onMouseleave: F
		}, [i[0] ||= l("div", { class: "fp-menu__label" }, [l("span", { class: "fp-menu__text" }, "⋯ 更多"), l("span", { class: "fp-menu__arrow" }, "▾")], -1), d.value === qr ? (C(), c("ul", Gr, [(C(!0), c(t, null, D(M.value, (t) => (C(), c("li", {
			key: t.key,
			class: v(["fp-menu__subitem", {
				"fp-menu__item--active": e.activeKey === t.key,
				"fp-menu__item--disabled": t.disabled
			}]),
			onClick: (e) => w(t)
		}, j(t.label), 11, Kr))), 128))])) : s("", !0)], 32)) : s("", !0)], 42, Nr));
	}
}), [["__scopeId", "data-v-2535d7c4"]]);
//#endregion
//#region src/utils/seededRandom.ts
function $(e) {
	let t = Math.sin(e * 127.1 + 311.7) * 43758.5453;
	return t - Math.floor(t);
}
//#endregion
//#region src/components/fp/FpMeteor.vue?vue&type=script&setup=true&lang.ts
var Xr = { class: "fp-meteor" }, Zr = { class: "fp-meteor__content" }, Qr = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpMeteor",
	props: { number: { default: 8 } },
	setup(e) {
		let n = e, r = a(() => Array.from({ length: n.number }, (e, t) => ({
			id: t,
			left: 4 + $(t * 3 + 1) * 92,
			top: $(t * 3 + 2) * 40,
			delay: $(t * 3 + 3) * 6,
			duration: 4 + $(t * 5 + 1) * 4
		})));
		return (e, n) => (C(), c("div", Xr, [(C(!0), c(t, null, D(r.value, (e) => (C(), c("span", {
			key: e.id,
			class: "fp-meteor__star",
			"aria-hidden": "true",
			style: y({
				left: `${e.left}%`,
				top: `${e.top}%`,
				"--fp-meteor-delay": `${e.delay}s`,
				"--fp-meteor-duration": `${e.duration}s`
			})
		}, null, 4))), 128)), l("div", Zr, [O(e.$slots, "default", {}, void 0, !0)])]));
	}
}), [["__scopeId", "data-v-56895b3d"]]), $r = ["aria-label"], ei = { class: "fp-modal__body" }, ti = {
	key: 0,
	class: "fp-modal__header"
}, ni = {
	key: 1,
	class: "fp-modal__title"
}, ri = { class: "fp-modal__content" }, ii = { class: "fp-modal__footer" }, ai = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpModal",
	props: {
		visible: {
			type: Boolean,
			default: !1
		},
		title: { default: "" },
		beforeClose: {}
	},
	emits: [
		"update:visible",
		"open",
		"closed"
	],
	setup(e, { emit: t }) {
		let i = e, a = t, u = E(null), d = E(i.visible);
		B(() => {
			d.value = i.visible;
		}), bn(u, d);
		function p() {
			a("update:visible", !1);
		}
		function m() {
			i.beforeClose ? i.beforeClose((e) => {
				e && p();
			}) : p();
		}
		function h() {
			i.visible && m();
		}
		function g(e) {
			e.key === "Escape" && i.visible && m();
		}
		function _() {
			a("closed");
		}
		return z(() => i.visible, (e, t) => {
			e && !t && a("open");
		}), B(() => {
			typeof document < "u" && (document.body.style.overflow = i.visible ? "hidden" : "");
		}), typeof window < "u" && window.addEventListener("keydown", g), b(() => {
			typeof window < "u" && window.removeEventListener("keydown", g), typeof document < "u" && (document.body.style.overflow = "");
		}), (t, i) => (C(), o(n, { to: "body" }, [f(r, {
			name: "modal",
			onAfterLeave: _
		}, {
			default: V(() => [e.visible ? (C(), c("div", {
				key: 0,
				class: "fp-modal",
				onClick: h
			}, [l("div", {
				ref_key: "boxRef",
				ref: u,
				class: "fp-modal__box",
				role: "dialog",
				"aria-modal": "true",
				"aria-label": e.title || "弹窗",
				tabindex: "-1",
				onClick: i[0] ||= W(() => {}, ["stop"])
			}, [l("div", ei, [t.$slots.header ? (C(), c("div", ti, [O(t.$slots, "header", {}, void 0, !0)])) : e.title ? (C(), c("div", ni, j(e.title), 1)) : s("", !0), l("div", ri, [O(t.$slots, "default", {}, void 0, !0)])]), l("div", ii, [O(t.$slots, "footer", {}, void 0, !0)])], 8, $r)])) : s("", !0)]),
			_: 3
		})]));
	}
}), [["__scopeId", "data-v-228e3a2e"]]), oi = 0, si = E([]), ci = /* @__PURE__ */ new Map();
function li(e) {
	let t = typeof e == "string" ? { message: e } : e, n = {
		id: ++oi,
		title: t.title ?? "",
		message: t.message ?? "",
		type: t.type ?? "info",
		duration: t.duration ?? 4500,
		position: t.position ?? "top-right",
		closable: t.closable ?? !0
	};
	return si.value.push(n), t.onClose && ci.set(n.id, t.onClose), n.duration > 0 && setTimeout(() => {
		ui(n.id);
	}, n.duration), n.id;
}
function ui(e) {
	let t = si.value.findIndex((t) => t.id === e);
	if (t === -1) return;
	si.value.splice(t, 1);
	let n = ci.get(e);
	n && (ci.delete(e), n());
}
function di() {
	for (let e of si.value) {
		let t = ci.get(e.id);
		t && (ci.delete(e.id), t());
	}
	si.value = [];
}
function fi() {
	return {
		notifications: si,
		showNotification: li,
		removeNotification: ui,
		clearNotifications: di
	};
}
//#endregion
//#region src/components/fp/FpNotificationHost.vue?vue&type=script&setup=true&lang.ts
var pi = { class: "fp-notification__content" }, mi = {
	key: 0,
	class: "fp-notification__title"
}, hi = {
	key: 1,
	class: "fp-notification__message"
}, gi = ["onClick"], _i = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpNotificationHost",
	setup(e) {
		let r = {
			success: "✓",
			error: "✕",
			warning: "⚠",
			info: "ℹ"
		}, u = {
			success: "#30d158",
			error: "#ff453a",
			warning: "#ff9f0a",
			info: "#0a84ff"
		}, d = [
			"top-right",
			"top-left",
			"bottom-right",
			"bottom-left"
		], p = a(() => {
			let e = {};
			for (let t of d) e[t] = [];
			for (let t of si.value) e[t.position].push(t);
			return e;
		});
		return (e, a) => (C(), o(n, { to: "body" }, [(C(), c(t, null, D(d, (e) => l("div", {
			key: e,
			class: v(["fp-notification-host", `fp-notification-host--${e}`]),
			"aria-live": "polite"
		}, [f(i, { name: "notification" }, {
			default: V(() => [(C(!0), c(t, null, D(p.value[e], (e) => (C(), c("div", {
				key: e.id,
				class: v(["fp-notification", `fp-notification--${e.type}`]),
				role: "alert"
			}, [
				l("span", {
					class: "fp-notification__icon",
					style: y({ color: u[e.type] })
				}, j(r[e.type]), 5),
				l("div", pi, [e.title ? (C(), c("div", mi, j(e.title), 1)) : s("", !0), e.message ? (C(), c("div", hi, j(e.message), 1)) : s("", !0)]),
				e.closable ? (C(), c("button", {
					key: 0,
					class: "fp-notification__close",
					"aria-label": "关闭通知",
					onClick: (t) => M(ui)(e.id)
				}, " ✕ ", 8, gi)) : s("", !0)
			], 2))), 128))]),
			_: 2
		}, 1024)], 2)), 64))]));
	}
}), [["__scopeId", "data-v-1183a2ed"]]), vi = {
	key: 0,
	class: "fp-pagination__total"
}, yi = ["value"], bi = ["value"], xi = ["disabled"], Si = ["aria-current", "onClick"], Ci = {
	key: 1,
	class: "fp-page fp-page--ellipsis",
	"aria-hidden": "true"
}, wi = ["disabled"], Ti = {
	key: 5,
	class: "fp-pagination__jumper"
}, Ei = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpPagination",
	props: {
		current: { default: 1 },
		total: { default: 0 },
		pageSize: { default: 10 },
		pageSizes: { default: () => [
			10,
			20,
			50,
			100
		] },
		layout: { default: "prev, pager, next" },
		background: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		showEllipsis: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"change",
		"update:current",
		"currentChange",
		"sizeChange",
		"prevClick",
		"nextClick"
	],
	setup(e, { emit: n }) {
		let r = e, i = n, o = a(() => Math.max(1, Math.ceil(r.total / r.pageSize))), u = a(() => Math.min(Math.max(1, r.current), o.value)), f = a(() => r.layout.split(",").map((e) => e.trim()).filter(Boolean)), p = a(() => {
			let e = o.value, t = u.value;
			if (!r.showEllipsis || e <= 7) {
				let t = [];
				for (let n = 1; n <= e; n++) t.push(n);
				return t;
			}
			let n = [];
			for (let r = t - 1; r <= t + 1; r++) r > 1 && r < e && n.push(r);
			let i = [1];
			return n.length && n[0] > 2 && i.push("ellipsis-start"), i.push(...n), n.length && n[n.length - 1] < e - 1 && i.push("ellipsis-end"), i.push(e), i;
		});
		function m(e) {
			let t = Math.min(Math.max(1, e), o.value);
			t !== u.value && (i("update:current", t), i("change", t), i("currentChange", t));
		}
		function h() {
			if (u.value <= 1) return;
			let e = u.value - 1;
			i("update:current", e), i("change", e), i("currentChange", e), i("prevClick", e);
		}
		function g() {
			if (u.value >= o.value) return;
			let e = u.value + 1;
			i("update:current", e), i("change", e), i("currentChange", e), i("nextClick", e);
		}
		function _(e) {
			let t = Number(e.target.value);
			t !== r.pageSize && (i("sizeChange", t), i("update:current", 1), i("change", 1), i("currentChange", 1));
		}
		let y = E("");
		function b() {
			let e = parseInt(y.value, 10);
			y.value = "", !Number.isNaN(e) && m(e);
		}
		return (n, r) => (C(), c("nav", {
			class: v(["fp-pagination", [`fp-pagination--${e.size}`, { "fp-pagination--background": e.background }]]),
			"aria-label": "分页"
		}, [(C(!0), c(t, null, D(f.value, (n) => (C(), c(t, { key: n }, [n === "total" ? (C(), c("span", vi, "共 " + j(e.total) + " 条", 1)) : n === "sizes" ? (C(), c("select", {
			key: 1,
			class: "fp-pagination__sizes",
			value: e.pageSize,
			"aria-label": "每页条数",
			onChange: _
		}, [(C(!0), c(t, null, D(e.pageSizes, (e) => (C(), c("option", {
			key: e,
			value: e
		}, j(e) + " 条/页 ", 9, bi))), 128))], 40, yi)) : n === "prev" ? (C(), c("button", {
			key: 2,
			type: "button",
			class: "fp-page",
			disabled: u.value <= 1,
			"aria-label": "上一页",
			onClick: h
		}, " ‹ ", 8, xi)) : n === "pager" ? (C(!0), c(t, { key: 3 }, D(p.value, (e, n) => (C(), c(t, { key: n }, [typeof e == "number" ? (C(), c("button", {
			key: 0,
			type: "button",
			class: v(["fp-page", { "fp-page--active": e === u.value }]),
			"aria-current": e === u.value ? "page" : void 0,
			onClick: (t) => m(e)
		}, j(e), 11, Si)) : (C(), c("span", Ci, "…"))], 64))), 128)) : n === "next" ? (C(), c("button", {
			key: 4,
			type: "button",
			class: "fp-page",
			disabled: u.value >= o.value,
			"aria-label": "下一页",
			onClick: g
		}, " › ", 8, wi)) : n === "jumper" ? (C(), c("span", Ti, [
			r[1] ||= d(" 前往 ", -1),
			H(l("input", {
				"onUpdate:modelValue": r[0] ||= (e) => y.value = e,
				class: "fp-pagination__jumper-input",
				type: "text",
				inputmode: "numeric",
				onKeyup: U(b, ["enter"])
			}, null, 544), [[L, y.value]]),
			r[2] ||= d(" 页 ", -1)
		])) : s("", !0)], 64))), 128))], 2));
	}
}), [["__scopeId", "data-v-1dca79ee"]]), Di = {
	type: "button",
	class: "fp-popover__trigger"
}, Oi = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpPopover",
	props: {
		visible: {
			type: Boolean,
			default: !1
		},
		trigger: { default: "click" },
		placement: { default: "bottom" },
		position: { default: void 0 },
		width: { default: void 0 },
		label: { default: "点击" }
	},
	emits: [
		"update:visible",
		"show",
		"hide"
	],
	setup(e, { emit: t }) {
		let n = e, i = t, o = a(() => n.placement ?? n.position ?? "bottom"), u = E(n.visible);
		z(() => n.visible, (e) => {
			d(e);
		});
		function d(e) {
			u.value !== e && (u.value = e, i("update:visible", e), i(e ? "show" : "hide"));
		}
		function p() {
			d(!u.value);
		}
		function m() {
			d(!0);
		}
		function h() {
			d(!1);
		}
		function g() {
			n.trigger === "click" && p();
		}
		function _() {
			n.trigger === "hover" && m();
		}
		function S() {
			n.trigger === "hover" && h();
		}
		function w() {
			n.trigger === "focus" && m();
		}
		function T() {
			n.trigger === "focus" && h();
		}
		function D() {
			n.trigger === "hover" && m();
		}
		function k() {
			n.trigger === "hover" && h();
		}
		function A(e) {
			u.value && n.trigger === "click" && (e.target.closest(".fp-popover") || h());
		}
		let M = a(() => n.width === void 0 || n.width === null ? {} : { width: typeof n.width == "number" ? `${n.width}px` : n.width });
		return x(() => document.addEventListener("click", A)), b(() => document.removeEventListener("click", A)), (t, n) => (C(), c("div", { class: v(["fp-popover", `fp-popover--${o.value}`]) }, [l("div", {
			class: "fp-popover__reference",
			tabindex: "0",
			onClick: g,
			onMouseenter: _,
			onMouseleave: S,
			onFocus: w,
			onBlur: T
		}, [O(t.$slots, "reference", {}, () => [O(t.$slots, "trigger", {}, () => [l("button", Di, j(e.label), 1)], !0)], !0)], 32), f(r, { name: "pop" }, {
			default: V(() => [u.value ? (C(), c("div", {
				key: 0,
				class: "fp-popover__content",
				style: y(M.value),
				role: "dialog",
				onMousedown: n[0] ||= W(() => {}, ["stop"]),
				onMouseenter: D,
				onMouseleave: k
			}, [O(t.$slots, "content", {}, () => [O(t.$slots, "default", {}, void 0, !0)], !0), n[1] ||= l("span", { class: "fp-popover__arrow" }, null, -1)], 36)) : s("", !0)]),
			_: 3
		})], 2));
	}
}), [["__scopeId", "data-v-98377253"]]), ki = { class: "fp-progress__wrap" }, Ai = ["aria-label", "aria-valuenow"], ji = {
	key: 0,
	class: "fp-progress__inner-text"
}, Mi = {
	key: 0,
	class: "fp-progress__text"
}, Ni = ["aria-label", "aria-valuenow"], Pi = {
	class: "fp-progress-dashboard__svg",
	viewBox: "0 0 100 100",
	preserveAspectRatio: "xMidYMax meet"
}, Fi = ["stroke-width"], Ii = [
	"stroke",
	"stroke-width",
	"stroke-dasharray"
], Li = { class: "fp-progress-dashboard__text" }, Ri = ["aria-label", "aria-valuenow"], zi = {
	class: "fp-progress-circle__svg",
	viewBox: "0 0 100 100"
}, Bi = ["stroke-width"], Vi = [
	"stroke",
	"stroke-width",
	"stroke-dashoffset"
], Hi = { class: "fp-progress-circle__text" }, Ui = {
	key: 3,
	class: "fp-progress__label"
}, Wi = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	inheritAttrs: !1,
	__name: "FpProgress",
	props: {
		value: { default: 0 },
		type: { default: "line" },
		tone: { default: "default" },
		striped: {
			type: Boolean,
			default: !1
		},
		label: { default: "" },
		showInfo: {
			type: Boolean,
			default: !0
		},
		size: { default: 80 },
		strokeWidth: { default: void 0 },
		textInside: {
			type: Boolean,
			default: !1
		},
		color: {
			type: [
				String,
				Array,
				Function
			],
			default: void 0
		},
		status: { default: void 0 }
	},
	setup(e) {
		let t = e, n = a(() => Math.max(0, Math.min(100, t.value))), r = a(() => Math.round(n.value)), i = a(() => `${r.value}%`), o = N(), u = a(() => o["aria-label"] || t.label || void 0), f = a(() => t.strokeWidth ?? 6), p = a(() => t.strokeWidth ?? 8), m = a(() => {
			switch (t.tone) {
				case "green": return "var(--color-success)";
				case "red": return "var(--color-danger)";
				case "warning": return "var(--color-warning)";
				default: return "var(--color-accent)";
			}
		}), h = a(() => {
			switch (t.status) {
				case "success": return "var(--color-success)";
				case "warning": return "var(--color-warning)";
				case "exception": return "var(--color-danger)";
				default: return "";
			}
		}), g = a(() => {
			let e = t.color;
			return typeof e == "function" ? e(n.value) : Array.isArray(e) ? `linear-gradient(90deg, ${e.join(", ")})` : typeof e == "string" ? e : h.value || m.value;
		}), _ = 2 * Math.PI * 40, b = a(() => _ * (1 - n.value / 100));
		return (t, a) => (C(), c("div", ki, [e.type === "line" ? (C(), c("div", {
			key: 0,
			class: "fp-progress",
			role: "progressbar",
			"aria-label": u.value,
			"aria-valuenow": r.value,
			"aria-valuemin": "0",
			"aria-valuemax": "100"
		}, [l("div", {
			class: v(["fp-progress__track", { "fp-progress__track--inset": e.textInside }]),
			style: y({ height: `${f.value}px` })
		}, [l("div", {
			class: v(["fp-progress__bar", [`fp-progress__bar--${e.tone}`, { "fp-progress__bar--striped": e.striped }]]),
			style: y({
				width: n.value + "%",
				background: g.value
			})
		}, [e.textInside ? (C(), c("span", ji, [O(t.$slots, "format", { percentage: r.value }, () => [d(j(i.value), 1)], !0)])) : s("", !0)], 6)], 6), e.showInfo && !e.textInside ? (C(), c("span", Mi, [O(t.$slots, "format", { percentage: r.value }, () => [d(j(i.value), 1)], !0)])) : s("", !0)], 8, Ai)) : e.type === "dashboard" ? (C(), c("div", {
			key: 1,
			class: "fp-progress-circle",
			role: "progressbar",
			"aria-label": u.value,
			"aria-valuenow": r.value,
			"aria-valuemin": "0",
			"aria-valuemax": "100",
			style: y({
				width: `${e.size}px`,
				height: `${e.size / 2}px`
			})
		}, [(C(), c("svg", Pi, [l("path", {
			d: "M 10 90 A 40 40 0 0 1 90 90",
			pathLength: "100",
			fill: "none",
			class: "fp-progress-circle__track",
			"stroke-width": p.value
		}, null, 8, Fi), l("path", {
			d: "M 10 90 A 40 40 0 0 1 90 90",
			pathLength: "100",
			fill: "none",
			class: "fp-progress-circle__bar",
			stroke: g.value,
			"stroke-width": p.value,
			"stroke-dasharray": `${n.value} 100`,
			"stroke-linecap": "round"
		}, null, 8, Ii)])), l("span", Li, [O(t.$slots, "format", { percentage: r.value }, () => [d(j(i.value), 1)], !0)])], 12, Ni)) : (C(), c("div", {
			key: 2,
			class: "fp-progress-circle",
			role: "progressbar",
			"aria-label": u.value,
			"aria-valuenow": r.value,
			"aria-valuemin": "0",
			"aria-valuemax": "100",
			style: y({
				width: `${e.size}px`,
				height: `${e.size}px`
			})
		}, [(C(), c("svg", zi, [l("circle", {
			class: "fp-progress-circle__track",
			cx: "50",
			cy: "50",
			r: 40,
			fill: "none",
			"stroke-width": p.value
		}, null, 8, Bi), l("circle", {
			class: "fp-progress-circle__bar",
			cx: "50",
			cy: "50",
			r: 40,
			fill: "none",
			stroke: g.value,
			"stroke-width": p.value,
			"stroke-dasharray": _,
			"stroke-dashoffset": b.value,
			"stroke-linecap": "round"
		}, null, 8, Vi)])), l("span", Hi, [O(t.$slots, "format", { percentage: r.value }, () => [d(j(i.value), 1)], !0)])], 12, Ri)), e.label ? (C(), c("div", Ui, j(e.label), 1)) : s("", !0)]));
	}
}), [["__scopeId", "data-v-09e18a88"]]), Gi = [
	"name",
	"value",
	"checked",
	"disabled"
], Ki = { class: "fp-radio__label" }, qi = Symbol("radioGroup"), Ji = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpRadio",
	props: {
		name: { default: void 0 },
		value: {},
		modelValue: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		border: {
			type: Boolean,
			default: !1
		}
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = h(qi, null), o = a(() => i ? i.modelValue : n.modelValue), s = a(() => i?.size ?? n.size), u = a(() => i ? i.disabled : n.disabled), d = P(), f = a(() => n.name ?? i?.name ?? d), p = a(() => o.value === n.value);
		function m() {
			i ? i.change(n.value) : (r("update:modelValue", n.value), r("change", n.value));
		}
		return (t, n) => (C(), c("label", { class: v(["fp-radio", [`fp-radio--${s.value}`, {
			checked: p.value,
			disabled: u.value,
			"fp-radio--border": e.border
		}]]) }, [
			l("input", {
				class: "fp-radio__input",
				type: "radio",
				name: f.value,
				value: e.value,
				checked: p.value,
				disabled: u.value,
				onChange: m
			}, null, 40, Gi),
			n[0] ||= l("span", {
				class: "fp-radio__dot",
				"aria-hidden": "true"
			}, null, -1),
			l("span", Ki, [O(t.$slots, "default", {}, void 0, !0)])
		], 2));
	}
}), [["__scopeId", "data-v-69c8167b"]]), Yi = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpRadioGroup",
	props: {
		modelValue: { default: "" },
		size: { default: "md" },
		disabled: {
			type: Boolean,
			default: !1
		},
		direction: { default: "horizontal" }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = P();
		function a(e) {
			r("update:modelValue", e), r("change", e);
		}
		return w(qi, {
			get name() {
				return i;
			},
			get modelValue() {
				return n.modelValue;
			},
			get size() {
				return n.size;
			},
			get disabled() {
				return n.disabled;
			},
			change: a
		}), (t, n) => (C(), c("div", {
			class: v(["fp-radio-group", [`fp-radio-group--${e.direction}`, { "fp-radio-group--disabled": e.disabled }]]),
			role: "radiogroup"
		}, [O(t.$slots, "default", {}, void 0, !0)], 2));
	}
}), [["__scopeId", "data-v-31e2f1aa"]]), Xi = [
	"tabindex",
	"aria-label",
	"aria-valuenow",
	"aria-valuemax"
], Zi = ["onClick", "onMousemove"], Qi = ["onClick", "onMousemove"], $i = {
	key: 0,
	class: "fp-rate__text"
}, ea = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpRate",
	props: {
		modelValue: { default: 0 },
		max: { default: 5 },
		disabled: {
			type: Boolean,
			default: !1
		},
		allowHalf: {
			type: Boolean,
			default: !1
		},
		allowClear: {
			type: Boolean,
			default: !1
		},
		showText: {
			type: Boolean,
			default: !1
		},
		texts: { default: () => [
			"极差",
			"失望",
			"一般",
			"满意",
			"惊喜"
		] },
		size: { default: "md" },
		ariaLabel: { default: void 0 }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E(0), u = E(!1), d = a(() => u.value ? o.value : r.modelValue), f = a(() => {
			let e = Math.min(Math.ceil(d.value) - 1, r.texts.length - 1);
			return e >= 0 ? r.texts[e] : "";
		});
		function p(e) {
			r.disabled || (i("update:modelValue", e), i("change", e));
		}
		function m(e, t) {
			let n = t && r.allowHalf ? e - .5 : e;
			if (r.allowClear && n === r.modelValue) {
				p(0);
				return;
			}
			p(n);
		}
		function h(e, t) {
			r.disabled || (u.value = !0, o.value = t && r.allowHalf ? e - .5 : e);
		}
		function g() {
			u.value = !1, o.value = 0;
		}
		function _(e) {
			if (r.disabled || ![
				"ArrowRight",
				"ArrowUp",
				"ArrowLeft",
				"ArrowDown",
				"Home",
				"End"
			].includes(e.key)) return;
			e.preventDefault();
			let t = r.allowHalf ? .5 : 1, n = r.modelValue;
			switch (e.key) {
				case "ArrowRight":
				case "ArrowUp":
					n = r.modelValue + t;
					break;
				case "ArrowLeft":
				case "ArrowDown":
					n = r.modelValue - t;
					break;
				case "Home":
					n = 0;
					break;
				case "End": n = r.max;
			}
			n = Math.min(r.max, Math.max(0, n)), p(Math.round(n * 10) / 10);
		}
		return (n, r) => (C(), c("div", {
			class: v(["fp-rate", [`fp-rate--${e.size}`, { "fp-rate--disabled": e.disabled }]]),
			role: "slider",
			tabindex: e.disabled ? -1 : 0,
			"aria-label": e.ariaLabel || void 0,
			"aria-valuenow": e.modelValue,
			"aria-valuemin": 0,
			"aria-valuemax": e.max,
			onMouseleave: g,
			onKeydown: _
		}, [(C(!0), c(t, null, D(e.max, (t) => (C(), c("span", {
			key: t,
			class: "fp-rate__star",
			onClick: (e) => m(t, !1),
			onMousemove: (e) => h(t, !1)
		}, [
			e.allowHalf ? (C(), c("span", {
				key: 0,
				class: "fp-rate__half",
				onClick: W((e) => m(t, !0), ["stop"]),
				onMousemove: W((e) => h(t, !0), ["stop"])
			}, null, 40, Qi)) : s("", !0),
			r[0] ||= l("span", { class: "fp-rate__star-bg" }, "★", -1),
			l("span", {
				class: "fp-rate__star-fg",
				style: y({ width: d.value >= t ? "100%" : d.value >= t - .5 ? "50%" : "0%" })
			}, "★", 4)
		], 40, Zi))), 128)), e.showText ? (C(), c("span", $i, j(f.value), 1)) : s("", !0)], 42, Xi));
	}
}), [["__scopeId", "data-v-8917fa49"]]), ta = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpRow",
	props: {
		gutter: { default: 0 },
		justify: { default: "start" },
		align: { default: "top" },
		wrap: {
			type: Boolean,
			default: !0
		},
		tag: { default: "div" }
	},
	setup(e) {
		return (t, n) => (C(), o(A(e.tag), {
			class: v(["fp-row", { "fp-row--no-wrap": !e.wrap }]),
			style: y({
				gap: Array.isArray(e.gutter) ? `${e.gutter[1]}px ${e.gutter[0]}px` : `0 ${e.gutter}px`,
				justifyContent: e.justify,
				alignItems: e.align === "top" ? "flex-start" : e.align === "bottom" ? "flex-end" : "center"
			})
		}, {
			default: V(() => [O(t.$slots, "default", {}, void 0, !0)]),
			_: 3
		}, 8, ["class", "style"]));
	}
}), [["__scopeId", "data-v-3e89e40a"]]), na = [
	"aria-checked",
	"aria-disabled",
	"tabindex",
	"onClick"
], ra = {
	key: 0,
	class: "fp-segmented__icon"
}, ia = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSegmented",
	props: {
		items: {},
		modelValue: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		block: {
			type: Boolean,
			default: !1
		},
		valueKey: { default: "value" },
		labelKey: { default: "label" }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: n }) {
		let r = e, i = (e) => String(e[r.valueKey] ?? ""), a = (e) => String(e[r.labelKey] ?? ""), o = n, u = E(null), f = E([]), p = E(0), m = Q(), h = Q(), g = (e) => {
			let t = u.value.getBoundingClientRect(), n = f.value[e].getBoundingClientRect();
			return {
				x: n.left - t.left - 2,
				w: n.width
			};
		}, y = () => {
			let e = u.value.querySelector(".fp-segmented__slider");
			if (!e) return;
			let t = Math.abs(m.velocity.value), n = Math.min(t * .003, .1), r = 1 + n * .8, i = 1 - n * .4;
			e.style.transform = `translateX(${m.value.value}px) scale(${r},${i})`, e.style.width = h.value.value + "px";
		};
		z([m.value, h.value], y);
		function S(e) {
			if (r.disabled || r.items[e]?.disabled || e === p.value) return;
			p.value = e;
			let t = i(r.items[e]);
			o("update:modelValue", t), o("change", t);
			let n = g(e);
			m.setTarget(n.x), h.setTarget(n.w);
		}
		function w(e) {
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
			e.preventDefault();
			let t = e.key === "ArrowRight" ? 1 : -1, n = (p.value + t + r.items.length) % r.items.length;
			S(n), f.value[n].focus();
		}
		function T() {
			let e = g(p.value);
			m.setValue(e.x), h.setValue(e.w), y();
		}
		function O() {
			if (f.value = Array.from(u.value?.querySelectorAll(".fp-segmented__item") ?? []), !f.value.length) return;
			let e = Math.max(0, r.items.findIndex((e) => i(e) === r.modelValue));
			p.value = e >= 0 ? e : 0;
			let t = g(p.value);
			m.setValue(t.x), h.setValue(t.w), y();
		}
		return x(() => {
			O(), window.addEventListener("resize", T);
		}), b(() => window.removeEventListener("resize", T)), z(() => r.modelValue, (e) => {
			let t = r.items.findIndex((t) => i(t) === e);
			t >= 0 && t !== p.value && (p.value = t, _(() => {
				let e = g(t);
				m.setTarget(e.x), h.setTarget(e.w);
			}));
		}), (n, r) => (C(), c("div", {
			ref_key: "container",
			ref: u,
			class: v(["fp-segmented", [`fp-segmented--${e.size}`, {
				"fp-segmented--block": e.block,
				"fp-segmented--disabled": e.disabled
			}]]),
			role: "radiogroup",
			"aria-label": "分段控件"
		}, [r[0] ||= l("div", { class: "fp-segmented__slider" }, null, -1), (C(!0), c(t, null, D(e.items, (e, t) => (C(), c("div", {
			key: i(e),
			ref_for: !0,
			ref_key: "itemEls",
			ref: f,
			class: v(["fp-segmented__item", {
				active: p.value === t,
				"fp-segmented__item--disabled": e.disabled
			}]),
			role: "radio",
			"aria-checked": p.value === t,
			"aria-disabled": e.disabled || void 0,
			tabindex: p.value === t ? 0 : -1,
			onClick: (e) => S(t),
			onKeydown: w
		}, [e.icon ? (C(), c("span", ra, j(e.icon), 1)) : s("", !0), d(" " + j(a(e)), 1)], 42, na))), 128))], 2));
	}
}), [["__scopeId", "data-v-5f61e507"]]), aa = [
	"id",
	"aria-expanded",
	"aria-activedescendant",
	"aria-invalid",
	"aria-disabled",
	"aria-label"
], oa = ["onClick"], sa = ["placeholder"], ca = {
	key: 2,
	class: "fp-select__label"
}, la = {
	key: 3,
	class: "fp-select__placeholder"
}, ua = ["aria-multiselectable"], da = { class: "fp-select__group-label" }, fa = [
	"id",
	"aria-selected",
	"disabled",
	"onClick"
], pa = { class: "fp-select__option-label" }, ma = {
	key: 0,
	class: "fp-select__option-check"
}, ha = {
	key: 0,
	class: "fp-select__empty"
}, ga = [
	"id",
	"aria-selected",
	"disabled",
	"onClick"
], _a = { class: "fp-select__option-label" }, va = {
	key: 0,
	class: "fp-select__option-check"
}, ya = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSelect",
	props: {
		modelValue: { default: null },
		options: { default: () => [] },
		groups: { default: () => [] },
		placeholder: { default: "请选择" },
		disabled: {
			type: Boolean,
			default: !1
		},
		clearable: {
			type: Boolean,
			default: !1
		},
		filterable: {
			type: Boolean,
			default: !1
		},
		multiple: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		error: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:modelValue",
		"change",
		"visibleChange",
		"clear"
	],
	setup(e, { emit: i }) {
		let u = e, p = i, m = P(), h = N(), g = `${m}-list`, { isInvalid: b, isDisabled: x } = Qe(m, {
			invalid: () => u.error,
			disabled: () => u.disabled
		}), S = E(null), w = E(null), T = E(!1), O = E(""), k = E(-1), A = E({});
		function F() {
			let e = S.value;
			if (!e) return;
			let t = e.getBoundingClientRect(), n = window.innerHeight - t.bottom, r = n < 280 && t.top > n;
			A.value = {
				top: r ? `${t.top - 8}px` : `${t.bottom + 6}px`,
				left: `${t.left}px`,
				width: `${t.width}px`,
				transform: r ? "translateY(-100%)" : "none"
			};
		}
		let I = a(() => u.groups.length > 0 ? u.groups.flatMap((e) => e.options) : u.options), R = a(() => {
			if (!O.value) return I.value;
			let e = O.value.toLowerCase();
			return I.value.filter((t) => t.label.toLowerCase().includes(e));
		}), B = a(() => {
			if (u.groups.length === 0) return [];
			if (!O.value) return u.groups;
			let e = O.value.toLowerCase();
			return u.groups.map((t) => ({
				label: t.label,
				options: t.options.filter((t) => t.label.toLowerCase().includes(e))
			})).filter((e) => e.options.length > 0);
		}), U = a(() => {
			if (u.multiple) return "";
			let e = u.modelValue;
			return e == null ? "" : I.value.find((t) => t.value === e)?.label ?? String(e);
		}), G = a(() => {
			if (!u.multiple) return [];
			let e = u.modelValue;
			return Array.isArray(e) ? e.map((e) => I.value.find((t) => t.value === e)).filter((e) => !!e) : [];
		}), K = a(() => u.multiple ? Array.isArray(u.modelValue) && u.modelValue.length > 0 : u.modelValue !== null && u.modelValue !== void 0 && u.modelValue !== "");
		function ee() {
			x.value || (T.value = !T.value, T.value ? (O.value = "", k.value = -1, _(F), p("visibleChange", !0), u.filterable && _(() => w.value?.focus())) : p("visibleChange", !1));
		}
		function q() {
			T.value && (T.value = !1, O.value = "", k.value = -1, p("visibleChange", !1));
		}
		Xe(S, q);
		function J(e) {
			if (!e.disabled) {
				if (u.multiple) {
					let t = Array.isArray(u.modelValue) ? [...u.modelValue] : [], n = t.indexOf(e.value);
					n >= 0 ? t.splice(n, 1) : t.push(e.value), p("update:modelValue", t), p("change", t), O.value = "";
				} else p("update:modelValue", e.value), p("change", e.value), q();
			}
		}
		function Y(e, t) {
			t.stopPropagation();
			let n = Array.isArray(u.modelValue) ? [...u.modelValue] : [], r = n.indexOf(e.value);
			r >= 0 && n.splice(r, 1), p("update:modelValue", n), p("change", n);
		}
		function te(e) {
			e.stopPropagation(), p("update:modelValue", u.multiple ? [] : null), p("change", u.multiple ? [] : null), p("clear");
		}
		function X(e) {
			if (x.value) return;
			if (!T.value && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
				e.preventDefault(), ee();
				return;
			}
			if (!T.value) return;
			let t = R.value.filter((e) => !e.disabled);
			switch (e.key) {
				case "ArrowDown":
					e.preventDefault(), k.value = (k.value + 1) % t.length;
					break;
				case "ArrowUp":
					e.preventDefault(), k.value = (k.value - 1 + t.length) % t.length;
					break;
				case "Enter":
					e.preventDefault(), k.value >= 0 && t[k.value] && J(t[k.value]);
					break;
				case "Escape": e.preventDefault(), q();
			}
		}
		function ne(e) {
			return R.value.filter((e) => !e.disabled)[k.value]?.value === e.value;
		}
		function Z(e) {
			return u.multiple ? Array.isArray(u.modelValue) && u.modelValue.includes(e.value) : u.modelValue === e.value;
		}
		let re = a(() => {
			if (k.value < 0) return;
			let e = R.value.filter((e) => !e.disabled)[k.value];
			return e ? `${g}-opt-${e.value}` : void 0;
		});
		return z(() => u.filterable, () => {
			T.value && u.filterable && _(() => w.value?.focus());
		}), (i, a) => (C(), c("div", {
			ref_key: "wrapperRef",
			ref: S,
			class: v(["fp-select", [`fp-select--${e.size}`, {
				"fp-select--open": T.value,
				"fp-select--disabled": M(x),
				"fp-select--error": M(b)
			}]])
		}, [l("div", {
			id: M(m),
			class: "fp-select__trigger",
			role: "combobox",
			"aria-expanded": T.value,
			"aria-controls": g,
			"aria-activedescendant": re.value,
			"aria-invalid": M(b) || void 0,
			"aria-disabled": M(x) || void 0,
			"aria-label": M(h)["aria-label"] || e.placeholder,
			"aria-haspopup": "listbox",
			tabindex: "0",
			onClick: ee,
			onKeydown: X
		}, [
			e.multiple && G.value.length > 0 ? (C(!0), c(t, { key: 0 }, D(G.value, (e) => (C(), c("span", {
				key: e.value,
				class: "fp-select__tag"
			}, [d(j(e.label) + " ", 1), l("button", {
				type: "button",
				class: "fp-select__tag-close",
				"aria-label": "移除",
				onClick: (t) => Y(e, t)
			}, "×", 8, oa)]))), 128)) : s("", !0),
			e.filterable && T.value ? H((C(), c("input", {
				key: 1,
				ref_key: "inputRef",
				ref: w,
				"onUpdate:modelValue": a[0] ||= (e) => O.value = e,
				class: "fp-select__input",
				placeholder: e.multiple && G.value.length > 0 ? "" : e.placeholder,
				onKeydown: X
			}, null, 40, sa)), [[L, O.value]]) : !e.multiple && U.value ? (C(), c("span", ca, j(U.value), 1)) : s("", !0),
			!K.value && !(e.filterable && T.value) ? (C(), c("span", la, j(e.placeholder), 1)) : s("", !0),
			e.clearable && K.value && !e.disabled ? (C(), c("button", {
				key: 4,
				type: "button",
				class: "fp-select__clear",
				"aria-label": "清除",
				onClick: te
			}, " × ")) : s("", !0),
			l("span", { class: v(["fp-select__arrow", { "fp-select__arrow--up": T.value }]) }, "▾", 2)
		], 40, aa), (C(), o(n, { to: "body" }, [f(r, { name: "select-dd" }, {
			default: V(() => [T.value ? (C(), c("div", {
				key: 0,
				id: g,
				class: "fp-select__dropdown",
				style: y(A.value),
				role: "listbox",
				"aria-multiselectable": e.multiple || void 0,
				onMousedown: a[1] ||= W(() => {}, ["stop"])
			}, [B.value.length > 0 ? (C(!0), c(t, { key: 0 }, D(B.value, (n) => (C(), c(t, { key: n.label }, [l("div", da, j(n.label), 1), (C(!0), c(t, null, D(n.options, (t) => (C(), c("button", {
				id: `${g}-opt-${t.value}`,
				key: t.value,
				type: "button",
				class: v(["fp-select__option", {
					"fp-select__option--active": ne(t),
					"fp-select__option--selected": Z(t),
					"fp-select__option--disabled": t.disabled
				}]),
				role: "option",
				"aria-selected": Z(t),
				disabled: t.disabled,
				onClick: (e) => J(t)
			}, [l("span", pa, j(t.label), 1), e.multiple && Z(t) ? (C(), c("span", ma, "✓")) : s("", !0)], 10, fa))), 128))], 64))), 128)) : (C(), c(t, { key: 1 }, [R.value.length === 0 ? (C(), c("div", ha, " 无匹配数据 ")) : s("", !0), (C(!0), c(t, null, D(R.value, (e) => (C(), c("button", {
				id: `${g}-opt-${e.value}`,
				key: e.value,
				type: "button",
				class: v(["fp-select__option", {
					"fp-select__option--active": ne(e),
					"fp-select__option--selected": Z(e),
					"fp-select__option--disabled": e.disabled
				}]),
				role: "option",
				"aria-selected": Z(e),
				disabled: e.disabled,
				onClick: (t) => J(e)
			}, [l("span", _a, j(e.label), 1), Z(e) ? (C(), c("span", va, "✓")) : s("", !0)], 10, ga))), 128))], 64))], 44, ua)) : s("", !0)]),
			_: 1
		})]))], 2));
	}
}), [["__scopeId", "data-v-c41013d0"]]), ba = {
	key: 0,
	class: "fp-sender__header"
}, xa = { class: "fp-sender__body" }, Sa = [
	"value",
	"placeholder",
	"disabled",
	"readonly",
	"aria-label"
], Ca = { class: "fp-sender__actions" }, wa = ["disabled"], Ta = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSender",
	props: {
		modelValue: { default: "" },
		placeholder: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		readonly: {
			type: Boolean,
			default: !1
		},
		loading: {
			type: Boolean,
			default: !1
		},
		submitType: { default: "enter" },
		autoSize: {
			type: [Boolean, Object],
			default: !0
		}
	},
	emits: [
		"update:modelValue",
		"change",
		"submit",
		"cancel",
		"focus",
		"blur"
	],
	setup(e, { expose: t, emit: n }) {
		let r = e, i = n, o = E(null), u = E(!1), d = a(() => !r.disabled && !r.readonly && !r.loading && r.modelValue.trim().length > 0);
		function f() {
			d.value && i("submit", r.modelValue);
		}
		function p() {
			r.loading && i("cancel");
		}
		function m(e) {
			if (e.key !== "Enter" || e.isComposing) return;
			let t = e.shiftKey;
			(r.submitType === "enter" ? !t : t) && (e.preventDefault(), f());
		}
		function h(e) {
			let t = e.target.value;
			i("update:modelValue", t), i("change", t);
		}
		function g() {
			let e = o.value;
			if (!e) return;
			let t = typeof r.autoSize == "object" ? r.autoSize : {};
			e.style.height = "auto";
			let n = e.scrollHeight;
			t.minRows && (n = Math.max(n, t.minRows * 21 + 24)), t.maxRows && (n = Math.min(n, t.maxRows * 21 + 24)), e.style.height = `${n}px`;
		}
		z(() => r.modelValue, () => {
			r.autoSize && _(g);
		});
		function y() {
			let e = o.value;
			e && (e.focus(), u.value = !0);
		}
		function b() {
			let e = o.value;
			e && (e.blur(), u.value = !1);
		}
		return t({
			focus: y,
			blur: b
		}), (t, n) => (C(), c("div", { class: v(["fp-sender", {
			"fp-sender--disabled": e.disabled,
			"fp-sender--focused": u.value
		}]) }, [t.$slots.header ? (C(), c("div", ba, [O(t.$slots, "header", {}, void 0, !0)])) : s("", !0), l("div", xa, [l("textarea", {
			ref_key: "textareaRef",
			ref: o,
			class: "fp-sender__textarea",
			rows: "1",
			value: e.modelValue,
			placeholder: e.placeholder,
			disabled: e.disabled,
			readonly: e.readonly,
			"aria-label": e.placeholder || "消息输入框",
			onInput: h,
			onKeydown: m,
			onFocus: n[0] ||= (e) => {
				u.value = !0, i("focus", e);
			},
			onBlur: n[1] ||= (e) => {
				u.value = !1, i("blur", e);
			}
		}, null, 40, Sa), l("div", Ca, [O(t.$slots, "actions", {
			loading: e.loading,
			disabled: !d.value,
			submit: f,
			cancel: p
		}, () => [e.loading ? (C(), c("button", {
			key: 0,
			type: "button",
			class: "fp-sender__btn fp-sender__btn--stop",
			"aria-label": "停止生成",
			onClick: p
		}, [...n[2] ||= [l("svg", {
			viewBox: "0 0 24 24",
			width: "12",
			height: "12",
			fill: "currentColor"
		}, [l("rect", {
			x: "6",
			y: "6",
			width: "12",
			height: "12",
			rx: "2"
		})], -1)]])) : (C(), c("button", {
			key: 1,
			type: "button",
			class: "fp-sender__btn",
			disabled: !d.value,
			"aria-label": "发送",
			onClick: f
		}, [...n[3] ||= [l("svg", {
			viewBox: "0 0 24 24",
			width: "16",
			height: "16",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "2.2",
			"stroke-linecap": "round",
			"stroke-linejoin": "round"
		}, [l("path", { d: "M12 19V5" }), l("path", { d: "m5 12 7-7 7 7" })], -1)]], 8, wa))], !0)])])], 2));
	}
}), [["__scopeId", "data-v-af76d7ab"]]), Ea = { class: "fp-skeleton__content" }, Da = {
	key: 0,
	class: "fp-skeleton__title"
}, Oa = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSkeleton",
	props: {
		loading: {
			type: Boolean,
			default: !0
		},
		rows: { default: 3 },
		avatar: {
			type: Boolean,
			default: !1
		},
		animated: {
			type: Boolean,
			default: !0
		},
		title: {
			type: Boolean,
			default: !0
		},
		throttle: { default: 0 },
		avatarSize: { default: 40 },
		avatarShape: { default: "circle" },
		paragraph: {
			type: [Boolean, Object],
			default: !0
		},
		round: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		let n = e, r = E(n.loading), i;
		z(() => n.loading, (e) => {
			i && clearTimeout(i), e && n.throttle > 0 ? (r.value = !1, i = setTimeout(() => {
				r.value = !0;
			}, n.throttle)) : r.value = e;
		}), b(() => {
			i && clearTimeout(i);
		});
		let o = a(() => n.loading && r.value), u = a(() => n.paragraph === !1 ? 0 : typeof n.paragraph == "object" && n.paragraph.rows != null ? n.paragraph.rows : n.rows), d = a(() => {
			let e = u.value, t = typeof n.paragraph == "object" ? n.paragraph.width : void 0;
			return Array.isArray(t) ? Array.from({ length: e }, (n, r) => t[r] ?? (r === e - 1 ? "60%" : "100%")) : typeof t == "string" ? Array(e).fill(t) : Array.from({ length: e }, (t, n) => n === e - 1 ? "60%" : "100%");
		});
		return (n, r) => o.value ? (C(), c("div", {
			key: 0,
			class: v(["fp-skeleton", {
				"fp-skeleton--animated": e.animated,
				"fp-skeleton--round": e.round
			}])
		}, [e.avatar ? (C(), c("div", {
			key: 0,
			class: v(["fp-skeleton__avatar", { "fp-skeleton__avatar--square": e.avatarShape === "square" }]),
			style: y({
				width: `${e.avatarSize}px`,
				height: `${e.avatarSize}px`
			})
		}, null, 6)) : s("", !0), l("div", Ea, [e.title ? (C(), c("div", Da)) : s("", !0), (C(!0), c(t, null, D(u.value, (e) => (C(), c("div", {
			key: e,
			class: "fp-skeleton__line",
			style: y({ width: d.value[e - 1] })
		}, null, 4))), 128))])], 2)) : O(n.$slots, "default", {}, void 0, !0, 1);
	}
}), [["__scopeId", "data-v-eb4d3c0c"]]), ka = [
	"min",
	"max",
	"step",
	"value",
	"disabled",
	"aria-label",
	"aria-labelledby"
], Aa = {
	key: 1,
	class: "fp-slider__marks"
}, ja = { class: "fp-slider__mark-label" }, Ma = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSlider",
	props: {
		modelValue: {},
		min: { default: 0 },
		max: { default: 100 },
		step: { default: 1 },
		disabled: {
			type: Boolean,
			default: !1
		},
		showTooltip: {
			type: Boolean,
			default: !0
		},
		formatTooltip: {
			type: Function,
			default: void 0
		},
		marks: { default: void 0 },
		ariaLabel: { default: void 0 },
		ariaLabelledby: { default: void 0 }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E(!1), u = a(() => {
			let e = r.max - r.min;
			return e <= 0 ? 0 : Math.min(100, Math.max(0, (r.modelValue - r.min) / e * 100));
		}), d = a(() => r.formatTooltip ? r.formatTooltip(r.modelValue) : String(r.modelValue)), f = a(() => r.marks ? Object.entries(r.marks).map(([e, t]) => {
			let n = Number(e), i = (n - r.min) / (r.max - r.min) * 100;
			return {
				value: n,
				label: t,
				pos: Math.min(100, Math.max(0, i))
			};
		}) : []);
		function p(e) {
			let t = Number(e.target.value);
			i("update:modelValue", t);
		}
		function m(e) {
			let t = Number(e.target.value);
			i("change", t), o.value = !1;
		}
		return (n, r) => (C(), c("div", {
			class: "fp-slider-wrap",
			style: y({ "--p": u.value })
		}, [
			r[4] ||= l("div", { class: "fp-slider-track" }, [l("div", { class: "fp-slider-fill" })], -1),
			l("input", {
				class: "fp-slider",
				type: "range",
				min: e.min,
				max: e.max,
				step: e.step,
				value: e.modelValue,
				disabled: e.disabled,
				"aria-label": e.ariaLabel || void 0,
				"aria-labelledby": e.ariaLabelledby || void 0,
				onInput: p,
				onChange: m,
				onFocus: r[0] ||= (e) => o.value = !0,
				onBlur: r[1] ||= (e) => o.value = !1,
				onMousedown: r[2] ||= (e) => o.value = !0
			}, null, 40, ka),
			e.showTooltip ? (C(), c("span", {
				key: 0,
				class: v(["fp-slider__tooltip", { "fp-slider__tooltip--visible": o.value }])
			}, j(d.value), 3)) : s("", !0),
			e.marks ? (C(), c("div", Aa, [(C(!0), c(t, null, D(f.value, (t) => (C(), c("span", {
				key: t.value,
				class: v(["fp-slider__mark", { "fp-slider__mark--active": e.modelValue >= t.value }]),
				style: y({ "--mp": t.pos })
			}, [r[3] ||= l("i", { class: "fp-slider__mark-dot" }, null, -1), l("span", ja, j(t.label), 1)], 6))), 128))])) : s("", !0)
		], 4));
	}
}), [["__scopeId", "data-v-e34d325e"]]), Na = {
	key: 0,
	class: "fp-space__separator"
}, Pa = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSpace",
	props: {
		direction: { default: "horizontal" },
		size: { default: "medium" },
		wrap: {
			type: Boolean,
			default: !1
		},
		align: { default: "center" },
		fill: {
			type: Boolean,
			default: !1
		}
	},
	setup(n) {
		let r = I(), i = {
			small: "8px",
			medium: "16px",
			large: "24px"
		}, l = a(() => (r.default?.() ?? []).filter((t) => t && typeof t != "boolean" && t.type !== e));
		return (e, a) => (C(), c("div", {
			class: v(["fp-space", [`fp-space--${n.direction}`, {
				"fp-space--wrap": n.wrap,
				"fp-space--fill": n.fill
			}]]),
			style: y({
				gap: typeof n.size == "number" ? `${n.size}px` : i[n.size],
				alignItems: n.direction === "horizontal" ? n.align : void 0,
				justifyItems: n.direction === "vertical" ? n.align : void 0
			})
		}, [(C(!0), c(t, null, D(l.value, (n, i) => (C(), c(t, { key: n.key ?? i }, [i > 0 && M(r).separator ? (C(), c("span", Na, [O(e.$slots, "separator", {}, void 0, !0)])) : s("", !0), (C(), o(A(n)))], 64))), 128))], 6));
	}
}), [["__scopeId", "data-v-6820e640"]]), Fa = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSpotlight",
	props: {
		color: { default: "rgba(0, 122, 255, 0.14)" },
		radius: { default: 220 }
	},
	setup(e) {
		let t = e, n = a(() => ({
			"--fp-spotlight-color": t.color,
			"--fp-spotlight-radius": `${t.radius}px`
		})), r = E(null), i = 0, o = 0, s = 0;
		function u() {
			i = 0;
			let e = r.value;
			e && (e.style.setProperty("--fp-spotlight-x", `${o}px`), e.style.setProperty("--fp-spotlight-y", `${s}px`));
		}
		function d(e) {
			let t = r.value;
			if (!t) return;
			let n = t.getBoundingClientRect();
			o = e.clientX - n.left, s = e.clientY - n.top, i ||= requestAnimationFrame(u);
		}
		function f() {
			let e = r.value;
			e && (i && cancelAnimationFrame(i), i = 0, e.style.setProperty("--fp-spotlight-opacity", "0"));
		}
		function p() {
			r.value?.style.setProperty("--fp-spotlight-opacity", "1");
		}
		return b(() => {
			i && cancelAnimationFrame(i);
		}), (e, t) => (C(), c("div", {
			ref_key: "rootRef",
			ref: r,
			class: "fp-spotlight",
			style: y(n.value),
			onMousemove: d,
			onMouseenter: p,
			onMouseleave: f
		}, [t[0] ||= l("div", {
			class: "fp-spotlight__glow",
			"aria-hidden": "true"
		}, null, -1), O(e.$slots, "default", {}, void 0, !0)], 36));
	}
}), [["__scopeId", "data-v-9dcb1d4b"]]), Ia = { class: "fp-starfield" }, La = { class: "fp-starfield__content" }, Ra = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpStarField",
	props: {
		count: { default: 80 },
		twinkle: {
			type: Boolean,
			default: !0
		}
	},
	setup(e) {
		let n = e, r = a(() => Array.from({ length: n.count }, (e, t) => ({
			id: t,
			left: $(t * 2 + 1) * 100,
			top: $(t * 2 + 2) * 100,
			size: 1 + Math.round($(t * 3 + 1) * 2),
			delay: $(t * 3 + 2) * 4,
			duration: 2.5 + $(t * 3 + 3) * 3
		})));
		return (n, i) => (C(), c("div", Ia, [(C(!0), c(t, null, D(r.value, (t) => (C(), c("span", {
			key: t.id,
			class: v(["fp-starfield__star", { "fp-starfield__star--twinkle": e.twinkle }]),
			"aria-hidden": "true",
			style: y({
				left: `${t.left}%`,
				top: `${t.top}%`,
				width: `${t.size}px`,
				height: `${t.size}px`,
				"--fp-star-delay": `${t.delay}s`,
				"--fp-star-duration": `${t.duration}s`
			})
		}, null, 6))), 128)), l("div", La, [O(n.$slots, "default", {}, void 0, !0)])]));
	}
}), [["__scopeId", "data-v-8cd9b490"]]), za = ["aria-label"], Ba = {
	key: 0,
	class: "fp-statistic__label"
}, Va = { class: "fp-statistic__content" }, Ha = {
	key: 0,
	class: "fp-statistic__prefix"
}, Ua = {
	key: 1,
	class: "fp-statistic__suffix"
}, Wa = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpStatistic",
	props: {
		label: { default: "" },
		value: { default: void 0 },
		prefix: { default: "" },
		suffix: { default: "" },
		precision: { default: void 0 },
		decimalSeparator: { default: "." },
		groupSeparator: { default: "," },
		valueStyle: { default: () => ({}) },
		animated: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		let t = e, n = E(t.value), r = 0;
		function i(e) {
			return typeof e == "number" && Number.isFinite(e);
		}
		let o = a(() => {
			if (t.precision !== void 0) return t.precision;
			if (i(t.value)) {
				let e = String(t.value);
				return e.includes(".") ? Math.min(e.split(".")[1].length, 10) : 0;
			}
			return 0;
		});
		function u(e) {
			if (e == null || e === "") return "-";
			if (typeof e == "string") return e;
			let n = Number(e);
			if (Number.isNaN(n)) return String(e);
			let r = o.value, i;
			i = Number.isFinite(n) ? n.toFixed(r) : String(n);
			let [a, s] = i.split("."), c = a.replace(/\B(?=(\d{3})+(?!\d))/g, t.groupSeparator);
			return s ? `${c}${t.decimalSeparator}${s}` : c;
		}
		function d(e) {
			cancelAnimationFrame(r);
			let t = performance.now(), i = o.value, a = (o) => {
				let s = Math.min(1, (o - t) / 900), c = 1 - (1 - s) ** 3, l = 0 + (e - 0) * c;
				n.value = Number(l.toFixed(i)), s < 1 && (r = requestAnimationFrame(a));
			};
			r = requestAnimationFrame(a);
		}
		x(() => {
			t.animated && i(t.value) && (n.value = 0, d(t.value));
		}), z(() => t.value, (e) => {
			t.animated && i(e) ? d(e) : n.value = e;
		});
		let f = a(() => u(n.value));
		return (t, n) => (C(), c("div", {
			class: "fp-statistic",
			role: "group",
			"aria-label": e.label || void 0
		}, [e.label ? (C(), c("div", Ba, j(e.label), 1)) : s("", !0), l("div", Va, [
			e.prefix ? (C(), c("span", Ha, j(e.prefix), 1)) : s("", !0),
			l("span", {
				class: "fp-statistic__value",
				style: y(e.valueStyle)
			}, j(f.value), 5),
			e.suffix ? (C(), c("span", Ua, j(e.suffix), 1)) : s("", !0)
		])], 8, za));
	}
}), [["__scopeId", "data-v-46917a0c"]]), Ga = { class: "fp-stepper" }, Ka = ["aria-hidden"], qa = { class: "fp-step__meta" }, Ja = { class: "fp-step__label" }, Ya = {
	key: 0,
	class: "fp-step__desc"
}, Xa = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpStepper",
	props: {
		steps: { default: () => [] },
		current: { default: 0 }
	},
	setup(e) {
		let n = e;
		function r(e) {
			return n.steps[e]?.status ? n.steps[e].status : e < n.current ? "finish" : e === n.current ? "process" : "wait";
		}
		return (n, i) => (C(), c("ol", Ga, [(C(!0), c(t, null, D(e.steps, (e, n) => (C(), c("li", {
			key: n,
			class: v(["fp-step", {
				done: r(n) === "finish",
				active: r(n) === "process",
				"fp-step--error": r(n) === "error"
			}])
		}, [l("span", {
			class: "fp-step__circle",
			"aria-hidden": r(n) === "finish" ? "true" : void 0
		}, [r(n) === "finish" ? (C(), c(t, { key: 0 }, [d("✓")], 64)) : r(n) === "error" ? (C(), c(t, { key: 1 }, [d("!")], 64)) : (C(), c(t, { key: 2 }, [d(j(n + 1), 1)], 64))], 8, Ka), l("span", qa, [l("span", Ja, j(e.label), 1), e.description ? (C(), c("span", Ya, j(e.description), 1)) : s("", !0)])], 2))), 128))]));
	}
}), [["__scopeId", "data-v-1602bc69"]]), Za = [
	"aria-checked",
	"aria-label",
	"aria-busy",
	"disabled",
	"onKeydown"
], Qa = {
	key: 2,
	class: "sr-only"
}, $a = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpSwitch",
	props: {
		modelValue: {
			type: Boolean,
			default: !1
		},
		label: { default: "" },
		description: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		loading: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" }
	},
	emits: ["update:modelValue", "change"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = E(n.modelValue), o = E(!1), l = Q({
			stiffness: 320,
			damping: 26,
			mass: 1
		}), u = Q({
			stiffness: 320,
			damping: 26,
			mass: 1
		}), d = {
			sm: {
				w: 36,
				h: 20,
				knob: 16,
				travel: 16
			},
			md: {
				w: 51,
				h: 31,
				knob: 27,
				travel: 20
			},
			lg: {
				w: 66,
				h: 40,
				knob: 36,
				travel: 26
			}
		}, f = a(() => d[n.size]), p = a(() => n.disabled || n.loading), m = a(() => ({
			width: `${f.value.w}px`,
			height: `${f.value.h}px`
		})), h = () => ({
			transform: `translateX(${l.value.value * f.value.travel}px) scale(${u.value.value})`,
			width: `${f.value.knob}px`,
			height: `${f.value.knob}px`
		});
		z(() => n.modelValue, (e) => {
			i.value = e;
		}), x(() => {
			l.setValue(+!!i.value), u.setValue(1);
		});
		function g() {
			r("update:modelValue", i.value), r("change", i.value);
		}
		function _() {
			p.value || (i.value = !i.value, l.setTarget(+!!i.value), u.setTarget(1), g());
		}
		function b() {
			p.value || (o.value = !0, u.setTarget(.88));
		}
		function S() {
			o.value && (o.value = !1, _());
		}
		function w() {
			o.value && (o.value = !1, u.setTarget(1));
		}
		return (t, n) => (C(), c("button", {
			class: v(["fp-switch", [`fp-switch--${e.size}`, {
				on: i.value,
				disabled: p.value,
				loading: e.loading
			}]]),
			style: y(m.value),
			role: "switch",
			"aria-checked": i.value,
			"aria-label": e.label || void 0,
			"aria-busy": e.loading || void 0,
			disabled: p.value,
			onMousedown: W(b, ["prevent"]),
			onMouseup: S,
			onMouseleave: w,
			onTouchstartPassive: b,
			onTouchend: S,
			onKeydown: U(W(_, ["prevent"]), ["space"])
		}, [e.loading ? (C(), c("span", {
			key: 0,
			class: "fp-switch__spinner",
			style: y({
				width: `${f.value.knob - 8}px`,
				height: `${f.value.knob - 8}px`
			}),
			"aria-hidden": "true"
		}, null, 4)) : (C(), c("span", {
			key: 1,
			class: "fp-switch__knob",
			style: y(h())
		}, null, 4)), e.description ? (C(), c("span", Qa, j(e.description), 1)) : s("", !0)], 46, Za));
	}
}), [["__scopeId", "data-v-75ad8bb1"]]), eo = {
	key: 0,
	class: "fp-table__bar"
}, to = { class: "fp-table__header" }, no = { class: "fp-table__actions" }, ro = { class: "fp-table__wrapper" }, io = { class: "fp-table" }, ao = {
	key: 0,
	class: "fp-table__th fp-table__th--check"
}, oo = ["checked"], so = {
	key: 1,
	class: "fp-table__th fp-table__th--expand",
	"aria-label": "展开"
}, co = ["onClick"], lo = { class: "fp-table__th-inner" }, uo = {
	key: 0,
	class: "fp-table__sort",
	"aria-hidden": "true"
}, fo = {
	key: 0,
	class: "fp-table__sort-arrow fp-table__sort-arrow--asc"
}, po = {
	key: 1,
	class: "fp-table__sort-arrow fp-table__sort-arrow--desc"
}, mo = {
	key: 2,
	class: "fp-table__sort-arrow fp-table__sort-arrow--idle"
}, ho = ["onClick", "onDblclick"], go = ["checked", "onChange"], _o = {
	key: 1,
	class: "fp-table__td fp-table__td--expand"
}, vo = ["aria-expanded", "onClick"], yo = ["onClick"], bo = ["colspan"], xo = {
	key: 0,
	class: "fp-table__empty"
}, So = { class: "fp-table__footer" }, Co = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTable",
	props: {
		columns: { default: () => [] },
		rows: { default: () => [] },
		data: { default: void 0 },
		stripe: {
			type: Boolean,
			default: !1
		},
		border: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		pagination: {
			type: Boolean,
			default: !1
		},
		selectable: {
			type: Boolean,
			default: !1
		},
		expandable: {
			type: Boolean,
			default: !1
		},
		emptyText: { default: "暂无数据" },
		rowKey: { default: "id" }
	},
	emits: [
		"rowClick",
		"rowDblclick",
		"sortChange",
		"selectionChange",
		"currentChange",
		"cellClick",
		"expandChange"
	],
	setup(e, { emit: n }) {
		let r = e, i = n, u = I(), f = a(() => r.data === void 0 ? r.rows : r.data);
		function p(e, t) {
			let n = e[r.rowKey];
			return n != null && n !== "" ? String(n) : `__index_${t}`;
		}
		let m = E(null), h = E(null);
		function g(e, t) {
			let n = typeof e == "number" ? e : null, r = typeof t == "number" ? t : null;
			return n !== null && r !== null ? n - r : String(e ?? "").localeCompare(String(t ?? ""), void 0, { numeric: !0 });
		}
		function _(e) {
			e.sortable && (m.value === e.key ? h.value === "asc" ? h.value = "desc" : (m.value = null, h.value = null) : (m.value = e.key, h.value = "asc"), i("sortChange", e.key, h.value));
		}
		let b = a(() => {
			let e = [...f.value];
			if (m.value && h.value) {
				let t = m.value, n = h.value === "asc" ? 1 : -1;
				e.sort((e, r) => g(e[t], r[t]) * n);
			}
			return e;
		}), x = E(/* @__PURE__ */ new Set()), S = a(() => f.value.map((e, t) => p(e, t))), w = a(() => f.value.length > 0 && S.value.every((e) => x.value.has(e)));
		function T() {
			let e = f.value.filter((e, t) => x.value.has(p(e, t)));
			i("selectionChange", e, [...x.value]);
		}
		function k(e) {
			let t = e.target.checked;
			x.value = t ? new Set(S.value) : /* @__PURE__ */ new Set(), T();
		}
		function A(e, t) {
			R.value = p(e, t), i("rowClick", e, t), i("currentChange", e, t);
		}
		function N(e) {
			let t = new Set(x.value);
			t.has(e) ? t.delete(e) : t.add(e), x.value = t, T();
		}
		let P = E(/* @__PURE__ */ new Set());
		function F(e) {
			return P.value.has(e);
		}
		function L(e, t) {
			let n = new Set(P.value), r = n.has(t);
			r ? n.delete(t) : n.add(t), P.value = n, i("expandChange", e, !r);
		}
		let R = E(null), z = E(1), B = a(() => Math.max(1, Math.ceil(b.value.length / 10))), V = a(() => {
			if (!r.pagination) return b.value;
			let e = (z.value - 1) * 10;
			return b.value.slice(e, e + 10);
		});
		function H(e) {
			z.value = Math.min(Math.max(1, e), B.value);
		}
		let U = a(() => f.value.length === 0);
		function G() {
			return r.pagination ? (z.value - 1) * 10 : 0;
		}
		let K = a(() => r.columns.length + +!!r.selectable + +!!r.expandable), ee = a(() => [`fp-table-root--${r.size}`, {
			"fp-table-root--stripe": r.stripe,
			"fp-table-root--border": r.border
		}]), q = (e) => {
			if (e.col.customRender) return e.col.customRender(e.row, e.index);
			let t = e.row[e.col.key];
			return t == null ? "" : String(t);
		};
		return q.props = [
			"col",
			"row",
			"index"
		], (n, r) => (C(), c("div", { class: v(["fp-table-root", ee.value]) }, [
			M(u).header || M(u).actions ? (C(), c("div", eo, [l("div", to, [O(n.$slots, "header", {}, void 0, !0)]), l("div", no, [O(n.$slots, "actions", {}, void 0, !0)])])) : s("", !0),
			l("div", ro, [l("table", io, [l("thead", null, [l("tr", null, [
				e.selectable ? (C(), c("th", ao, [l("input", {
					type: "checkbox",
					class: "fp-table__checkbox",
					checked: w.value,
					"aria-label": "全选",
					onChange: k
				}, null, 40, oo)])) : s("", !0),
				e.expandable ? (C(), c("th", so)) : s("", !0),
				(C(!0), c(t, null, D(e.columns, (e) => (C(), c("th", {
					key: e.key,
					class: v(["fp-table__th", {
						"fp-table__th--sortable": e.sortable,
						"fp-table__th--sorting": m.value === e.key,
						"fp-table__th--fixed-left": e.fixed === "left",
						"fp-table__th--fixed-right": e.fixed === "right"
					}]),
					style: y(e.width ? { width: e.width } : void 0),
					onClick: (t) => e.sortable && _(e)
				}, [l("span", lo, [d(j(e.label) + " ", 1), e.sortable ? (C(), c("span", uo, [m.value === e.key && h.value === "asc" ? (C(), c("span", fo, "↑")) : m.value === e.key && h.value === "desc" ? (C(), c("span", po, "↓")) : (C(), c("span", mo, "⇅"))])) : s("", !0)])], 14, co))), 128))
			])]), l("tbody", null, [(C(!0), c(t, null, D(V.value, (a, u) => (C(), c(t, { key: p(a, G() + u) }, [l("tr", {
				class: v(["fp-table__row", {
					"fp-table__row--selected": x.value.has(p(a, G() + u)),
					"fp-table__row--current": R.value === p(a, G() + u),
					"fp-table__row--stripe": e.stripe && u % 2 == 1
				}]),
				onClick: (e) => A(a, G() + u),
				onDblclick: (e) => i("rowDblclick", a, G() + u)
			}, [
				e.selectable ? (C(), c("td", {
					key: 0,
					class: "fp-table__td fp-table__td--check",
					onClick: r[0] ||= W(() => {}, ["stop"])
				}, [l("input", {
					type: "checkbox",
					class: "fp-table__checkbox",
					checked: x.value.has(p(a, G() + u)),
					"aria-label": "选择行",
					onChange: (e) => N(p(a, G() + u))
				}, null, 40, go)])) : s("", !0),
				e.expandable ? (C(), c("td", _o, [l("button", {
					type: "button",
					class: v(["fp-table__expand-btn", { "fp-table__expand-btn--open": F(p(a, G() + u)) }]),
					"aria-expanded": F(p(a, G() + u)),
					"aria-label": "展开行",
					onClick: W((e) => L(a, p(a, G() + u)), ["stop"])
				}, " › ", 10, vo)])) : s("", !0),
				(C(!0), c(t, null, D(e.columns, (e) => (C(), c("td", {
					key: e.key,
					class: v(["fp-table__td", {
						"fp-table__td--fixed-left": e.fixed === "left",
						"fp-table__td--fixed-right": e.fixed === "right"
					}]),
					onClick: (t) => i("cellClick", a, e, G() + u)
				}, [O(n.$slots, e.key, {
					row: a,
					index: G() + u
				}, () => [e.customRender ? (C(), o(q, {
					key: 0,
					col: e,
					row: a,
					index: G() + u
				}, null, 8, [
					"col",
					"row",
					"index"
				])) : (C(), c(t, { key: 1 }, [d(j(a[e.key]), 1)], 64))], !0)], 10, yo))), 128))
			], 42, ho), e.expandable && F(p(a, G() + u)) ? (C(), c("tr", {
				key: `${p(a, G() + u)}__expand`,
				class: "fp-table__expand-row"
			}, [l("td", { colspan: K.value }, [O(n.$slots, "expand", {
				row: a,
				index: G() + u
			}, void 0, !0)], 8, bo)])) : s("", !0)], 64))), 128))])]), U.value ? (C(), c("div", xo, [O(n.$slots, "empty", {}, () => [d(j(e.emptyText), 1)], !0)])) : s("", !0)]),
			l("div", So, [e.pagination ? (C(), o(Ei, {
				key: 0,
				current: z.value,
				total: B.value,
				onChange: H
			}, null, 8, ["current", "total"])) : s("", !0), O(n.$slots, "footer", {}, void 0, !0)])
		], 2));
	}
}), [["__scopeId", "data-v-0a618ac0"]]), wo = ["aria-label"], To = [
	"aria-selected",
	"aria-disabled",
	"disabled",
	"tabindex",
	"onClick"
], Eo = { class: "fp-tab__label" }, Do = ["onClick"], Oo = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTabs",
	props: {
		tabs: { default: () => [] },
		modelValue: { default: "" },
		ariaLabel: { default: "标签页" },
		type: { default: "" },
		closable: {
			type: Boolean,
			default: !1
		},
		addable: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" }
	},
	emits: [
		"update:modelValue",
		"tabClick",
		"tabRemove",
		"tabAdd"
	],
	setup(e, { emit: n }) {
		let r = e, i = n, o = E([]), u = a(() => {
			let e = r.tabs.findIndex((e) => e.value === r.modelValue);
			return e >= 0 ? e : 0;
		});
		function f(e) {
			e !== r.modelValue && i("update:modelValue", e);
		}
		function p(e) {
			e.disabled || (i("tabClick", e), f(e.value));
		}
		function m(e, t) {
			e.stopPropagation(), i("tabRemove", t.value);
		}
		function h() {
			i("tabAdd");
		}
		function g(e) {
			o.value[e]?.focus();
		}
		function _(e) {
			let t = r.tabs.length;
			if (t === 0 || ![
				"ArrowRight",
				"ArrowLeft",
				"Home",
				"End"
			].includes(e.key)) return;
			e.preventDefault();
			let n = (e, n) => {
				let i = n, a = 0;
				do
					i = (i + e + t) % t, a++;
				while (r.tabs[i]?.disabled && a <= t);
				return r.tabs[i]?.disabled ? n : i;
			}, i = u.value;
			switch (e.key) {
				case "ArrowRight":
					i = n(1, u.value);
					break;
				case "ArrowLeft":
					i = n(-1, u.value);
					break;
				case "Home":
					i = n(1, -1);
					break;
				case "End": i = n(-1, t);
			}
			f(r.tabs[i].value), g(i);
		}
		return (n, r) => (C(), c("div", {
			class: v(["fp-tabs", [`fp-tabs--${e.type || "underline"}`, `fp-tabs--${e.size}`]]),
			role: "tablist",
			"aria-label": e.ariaLabel
		}, [(C(!0), c(t, null, D(e.tabs, (t, r) => (C(), c("button", {
			key: t.value,
			ref_for: !0,
			ref_key: "itemEls",
			ref: o,
			type: "button",
			class: v(["fp-tab", { "fp-tab--active": t.value === e.modelValue }]),
			role: "tab",
			"aria-selected": t.value === e.modelValue,
			"aria-disabled": t.disabled || void 0,
			disabled: t.disabled,
			tabindex: r === u.value ? 0 : -1,
			onClick: (e) => p(t),
			onKeydown: _
		}, [l("span", Eo, [O(n.$slots, "label", {
			tab: t,
			index: r
		}, () => [d(j(t.label), 1)], !0)]), e.closable && !t.disabled ? (C(), c("span", {
			key: 0,
			class: "fp-tab__close",
			role: "button",
			"aria-label": "关闭标签",
			onClick: (e) => m(e, t)
		}, " × ", 8, Do)) : s("", !0)], 42, To))), 128)), e.addable ? (C(), c("button", {
			key: 0,
			type: "button",
			class: "fp-tab fp-tab--add",
			"aria-label": "添加标签",
			onClick: h
		}, " + ")) : s("", !0)], 10, wo));
	}
}), [["__scopeId", "data-v-bbb2d86e"]]), ko = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTag",
	props: {
		tone: {},
		type: {},
		size: { default: "md" },
		effect: { default: "light" },
		closable: {
			type: Boolean,
			default: !1
		},
		dismissible: {
			type: Boolean,
			default: !1
		},
		round: {
			type: Boolean,
			default: !0
		}
	},
	emits: ["close"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = {
			primary: "blue",
			success: "green",
			warning: "orange",
			danger: "red",
			info: "purple"
		}, o = a(() => n.tone ?? (n.type ? i[n.type] : "default")), l = a(() => n.closable || n.dismissible);
		return (t, n) => (C(), c("span", { class: v(["fp-tag", [
			`fp-tag--${o.value}`,
			`fp-tag--${e.size}`,
			`fp-tag--effect-${e.effect}`,
			{ "fp-tag--square": !e.round }
		]]) }, [O(t.$slots, "default", {}, void 0, !0), l.value ? (C(), c("button", {
			key: 0,
			type: "button",
			class: "fp-tag__close",
			"aria-label": "移除",
			onClick: n[0] ||= (e) => r("close")
		}, " × ")) : s("", !0)], 2));
	}
}), [["__scopeId", "data-v-174f86a0"]]), Ao = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTextGenerate",
	props: {
		text: { default: "" },
		duration: { default: .5 },
		stagger: { default: .03 },
		blur: {
			type: Boolean,
			default: !0
		},
		triggerOnView: {
			type: Boolean,
			default: !0
		},
		tag: { default: "p" }
	},
	setup(e) {
		let n = e, r = E(null), { inView: i } = $n(r, { once: !0 }), s = a(() => Array.from(n.text)), l = a(() => !n.triggerOnView || i.value);
		return (n, i) => (C(), o(A(e.tag), {
			ref_key: "rootRef",
			ref: r,
			class: v(["fp-text-generate", {
				"fp-text-generate--playing": l.value,
				"fp-text-generate--blur": e.blur
			}]),
			"aria-label": e.text
		}, {
			default: V(() => [(C(!0), c(t, null, D(s.value, (t, n) => (C(), c("span", {
				key: n,
				class: "fp-text-generate__char",
				"aria-hidden": "true",
				style: y({
					animationDuration: `${e.duration}s`,
					animationDelay: `${n * e.stagger}s`
				})
			}, j(t), 5))), 128))]),
			_: 1
		}, 8, ["class", "aria-label"]));
	}
}), [["__scopeId", "data-v-2da22d93"]]), jo = ["for"], Mo = { class: "fp-textarea__wrap" }, No = [
	"id",
	"value",
	"placeholder",
	"disabled",
	"readonly",
	"autofocus",
	"maxlength",
	"rows",
	"aria-invalid",
	"aria-describedby"
], Po = {
	key: 0,
	class: "fp-textarea__count"
}, Fo = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTextarea",
	props: {
		modelValue: { default: "" },
		placeholder: { default: "" },
		disabled: {
			type: Boolean,
			default: !1
		},
		readonly: {
			type: Boolean,
			default: !1
		},
		autofocus: {
			type: Boolean,
			default: !1
		},
		maxlength: { default: void 0 },
		showCount: {
			type: Boolean,
			default: !1
		},
		showWordLimit: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		label: { default: "" },
		error: {
			type: Boolean,
			default: !1
		},
		errorMessage: { default: "" },
		help: { default: "" },
		rows: { default: 3 },
		autosize: {
			type: [Boolean, Object],
			default: !1
		},
		resize: { default: "vertical" }
	},
	emits: [
		"update:modelValue",
		"change",
		"blur",
		"focus"
	],
	setup(e, { emit: t }) {
		let n = e, r = t, i = P(), o = `${i}-desc`, u = E(null), { isInvalid: d, isDisabled: f, describedBy: p } = Qe(i, {
			invalid: () => n.error,
			disabled: () => n.disabled,
			helpId: () => n.help || n.errorMessage ? o : void 0
		}), m = a(() => n.showWordLimit || n.showCount), h = a(() => (n.modelValue || "").length);
		function g(e) {
			let t = e.target.value;
			r("update:modelValue", t), r("change", t), n.autosize && _(y);
		}
		function y() {
			let e = u.value;
			if (!e) return;
			let t = typeof n.autosize == "object" ? n.autosize : {};
			e.style.height = "auto";
			let r = e.scrollHeight;
			t.minRows && (r = Math.max(r, t.minRows * 20 + 36)), t.maxRows && (r = Math.min(r, t.maxRows * 20 + 36)), e.style.height = `${r}px`;
		}
		return x(() => {
			n.autosize && y();
		}), z(() => n.autosize, () => _(y)), (t, n) => (C(), c("div", { class: v(["fp-textarea", [`fp-textarea--${e.size}`, {
			"fp-textarea--disabled": M(f),
			"fp-textarea--readonly": e.readonly,
			"fp-textarea--error": M(d)
		}]]) }, [
			e.label ? (C(), c("label", {
				key: 0,
				for: M(i),
				class: "fp-textarea__label"
			}, j(e.label), 9, jo)) : s("", !0),
			l("div", Mo, [l("textarea", {
				id: M(i),
				ref_key: "textareaRef",
				ref: u,
				class: v(["fp-textarea__field", `fp-textarea__field--resize-${e.resize}`]),
				value: e.modelValue,
				placeholder: e.placeholder,
				disabled: M(f),
				readonly: e.readonly,
				autofocus: e.autofocus,
				maxlength: e.maxlength,
				rows: e.rows,
				"aria-invalid": M(d) || void 0,
				"aria-describedby": M(p),
				onInput: g,
				onBlur: n[0] ||= (e) => r("blur", e),
				onFocus: n[1] ||= (e) => r("focus", e)
			}, null, 42, No), m.value ? (C(), c("span", Po, j(h.value) + j(e.maxlength ? ` / ${e.maxlength}` : ""), 1)) : s("", !0)]),
			e.help && !e.error ? (C(), c("span", {
				key: 1,
				id: o,
				class: "fp-textarea__help"
			}, j(e.help), 1)) : s("", !0),
			e.error && e.errorMessage ? (C(), c("span", {
				key: 2,
				id: o,
				class: "fp-textarea__error"
			}, j(e.errorMessage), 1)) : s("", !0)
		], 2));
	}
}), [["__scopeId", "data-v-88d4cac0"]]), Io = { class: "fp-thought-chain__dot" }, Lo = {
	key: 0,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	"stroke-width": "3",
	"stroke-linecap": "round",
	"stroke-linejoin": "round"
}, Ro = {
	key: 1,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	"stroke-width": "3",
	"stroke-linecap": "round"
}, zo = {
	key: 2,
	class: "fp-thought-chain__spinner"
}, Bo = ["disabled", "onClick"], Vo = { class: "fp-thought-chain__title" }, Ho = {
	key: 0,
	class: "fp-thought-chain__desc"
}, Uo = {
	key: 2,
	class: "fp-thought-chain__content"
}, Wo = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpThoughtChain",
	props: /*@__PURE__*/ g({
		items: { default: () => [] },
		size: { default: "md" },
		expandable: {
			type: Boolean,
			default: !0
		}
	}, {
		expanded: { default: () => ({}) },
		expandedModifiers: {}
	}),
	emits: /*@__PURE__*/ g(["itemClick"], ["update:expanded"]),
	setup(e) {
		let n = e, r = F(e, "expanded"), i = a(() => ({
			sm: {
				dot: 18,
				font: 12,
				title: 12
			},
			md: {
				dot: 22,
				font: 13,
				title: 13
			},
			lg: {
				dot: 26,
				font: 14,
				title: 14
			}
		})[n.size]);
		function o(e) {
			n.expandable && e.content !== void 0 && (r.value = {
				...r.value,
				[e.key]: !r.value[e.key]
			});
		}
		function u(e) {
			switch (e) {
				case "success": return "check";
				case "error": return "cross";
				case "loading": return "spinner";
				default: return "circle";
			}
		}
		return (n, a) => (C(), c("ol", {
			class: "fp-thought-chain",
			style: y({
				"--tc-dot": `${i.value.dot}px`,
				"--tc-font": `${i.value.font}px`,
				"--tc-title": `${i.value.title}px`
			})
		}, [(C(!0), c(t, null, D(e.items, (t, i) => (C(), c("li", {
			key: t.key,
			class: v(["fp-thought-chain__item", [`fp-thought-chain__item--${t.status ?? "pending"}`, {
				"fp-thought-chain__item--last": i === e.items.length - 1,
				"fp-thought-chain__item--clickable": e.expandable && t.content !== void 0
			}]])
		}, [l("span", Io, [u(t.status ?? "pending") === "check" ? (C(), c("svg", Lo, [...a[0] ||= [l("path", { d: "m5 13 4 4L19 7" }, null, -1)]])) : u(t.status ?? "pending") === "cross" ? (C(), c("svg", Ro, [...a[1] ||= [l("path", { d: "M6 6l12 12M18 6L6 18" }, null, -1)]])) : u(t.status ?? "pending") === "spinner" ? (C(), c("span", zo)) : s("", !0)]), l("button", {
			type: "button",
			class: "fp-thought-chain__body",
			disabled: !(e.expandable && t.content !== void 0),
			onClick: (e) => {
				o(t), n.$emit("itemClick", t);
			}
		}, [
			l("span", Vo, j(t.title), 1),
			t.description ? (C(), c("span", Ho, j(t.description), 1)) : s("", !0),
			e.expandable && t.content !== void 0 ? (C(), c("span", {
				key: 1,
				class: v(["fp-thought-chain__arrow", { "fp-thought-chain__arrow--open": r.value[t.key] }]),
				"aria-hidden": "true"
			}, [...a[2] ||= [l("svg", {
				viewBox: "0 0 24 24",
				width: "12",
				height: "12",
				fill: "none",
				stroke: "currentColor",
				"stroke-width": "2.5",
				"stroke-linecap": "round",
				"stroke-linejoin": "round"
			}, [l("path", { d: "m9 18 6-6-6-6" })], -1)]], 2)) : s("", !0),
			r.value[t.key] && t.content ? (C(), c("span", Uo, j(t.content), 1)) : s("", !0)
		], 8, Bo)], 2))), 128))], 4));
	}
}), [["__scopeId", "data-v-8abc06ce"]]), Go = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTiltCard",
	props: {
		maxTilt: { default: 10 },
		perspective: { default: 900 }
	},
	setup(e) {
		let t = e, n = E(null), r = Q({
			stiffness: 260,
			damping: 22
		}), i = Q({
			stiffness: 260,
			damping: 22
		}), o = a(() => ({
			transform: `perspective(${t.perspective}px) rotateX(${r.value.value}deg) rotateY(${i.value.value}deg)`,
			transformStyle: "preserve-3d"
		}));
		function s(e) {
			let a = n.value;
			if (!a || er()) return;
			let o = a.getBoundingClientRect(), s = (e.clientX - o.left) / o.width * 2 - 1, c = (e.clientY - o.top) / o.height * 2 - 1;
			r.setTarget(-c * t.maxTilt), i.setTarget(s * t.maxTilt);
		}
		function l() {
			r.setTarget(0), i.setTarget(0);
		}
		return b(() => {
			r.stop(), i.stop();
		}), (e, t) => (C(), c("div", {
			ref_key: "rootRef",
			ref: n,
			class: "fp-tilt-card",
			style: y(o.value),
			onMousemove: s,
			onMouseleave: l
		}, [O(e.$slots, "default", {}, void 0, !0)], 36));
	}
}), [["__scopeId", "data-v-acc4c23f"]]), Ko = ["aria-expanded"], qo = {
	key: 0,
	class: "fp-time-picker__label"
}, Jo = {
	key: 1,
	class: "fp-time-picker__placeholder"
}, Yo = {
	key: 0,
	class: "fp-time-picker__column"
}, Xo = ["onClick"], Zo = { class: "fp-time-picker__column" }, Qo = ["onClick"], $o = { class: "fp-time-picker__column" }, es = ["onClick"], ts = {
	key: 1,
	class: "fp-time-picker__column"
}, ns = ["onClick"], rs = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTimePicker",
	props: {
		modelValue: { default: null },
		placeholder: { default: "请选择时间" },
		disabled: {
			type: Boolean,
			default: !1
		},
		clearable: {
			type: Boolean,
			default: !1
		},
		size: { default: "md" },
		format: { default: "HH:mm:ss" },
		use12Hours: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:modelValue",
		"change",
		"visibleChange",
		"clear"
	],
	setup(e, { emit: i }) {
		let u = e, d = i, p = E(null), m = E(!1), h = E({}), g = a(() => u.format === "HH:mm:ss"), b = a(() => {
			if (!u.modelValue) return {
				h: 0,
				m: 0,
				s: 0
			};
			let e = u.modelValue.split(":").map((e) => parseInt(e, 10) || 0);
			return {
				h: e[0] ?? 0,
				m: e[1] ?? 0,
				s: e[2] ?? 0
			};
		}), x = a(() => b.value.h >= 12 ? "PM" : "AM"), S = a(() => {
			if (!u.use12Hours) return b.value.h;
			let e = b.value.h % 12;
			return e === 0 ? 12 : e;
		}), w = a(() => u.use12Hours ? Array.from({ length: 12 }, (e, t) => t + 1) : Array.from({ length: 24 }, (e, t) => t)), T = a(() => Array.from({ length: 60 }, (e, t) => t)), O = a(() => Array.from({ length: 60 }, (e, t) => t)), k = (e) => String(e).padStart(2, "0");
		function A(e, t, n) {
			let r = [k(e), k(t)];
			return g.value && r.push(k(n)), r.join(":");
		}
		function M(e) {
			let t = e;
			if (u.use12Hours) {
				let n = x.value === "PM";
				t = e === 12 ? n ? 12 : 0 : n ? e + 12 : e;
			}
			I(t, b.value.m, b.value.s);
		}
		function N(e) {
			I(b.value.h, e, b.value.s);
		}
		function P(e) {
			I(b.value.h, b.value.m, e);
		}
		function F(e) {
			let t = b.value.h;
			e === "PM" && t < 12 && (t += 12), e === "AM" && t >= 12 && (t -= 12), I(t, b.value.m, b.value.s);
		}
		function I(e, t, n) {
			let r = A(e, t, n);
			d("update:modelValue", r), d("change", r);
		}
		function L() {
			let e = p.value;
			if (!e) return;
			let t = e.getBoundingClientRect(), n = window.innerHeight - t.bottom, r = n < 260 && t.top > n;
			h.value = {
				top: r ? `${t.top - 8}px` : `${t.bottom + 6}px`,
				left: `${t.left}px`,
				transform: r ? "translateY(-100%)" : "none"
			};
		}
		function R() {
			u.disabled || (m.value = !m.value, m.value ? (_(L), d("visibleChange", !0)) : d("visibleChange", !1));
		}
		function z() {
			m.value && (m.value = !1, d("visibleChange", !1));
		}
		Xe(p, z);
		let B = a(() => u.modelValue !== null && u.modelValue !== "");
		function H(e) {
			e.stopPropagation(), d("update:modelValue", null), d("change", null), d("clear");
		}
		function U(e) {
			if (!u.disabled) {
				if (e.key === "Escape" && m.value) {
					e.preventDefault(), z();
					return;
				}
				if (e.key === "ArrowUp" || e.key === "ArrowDown") {
					e.preventDefault();
					let t = e.key === "ArrowUp" ? 1 : -1, n = (b.value.m + t + 60) % 60;
					I(b.value.h, n, b.value.s);
				}
			}
		}
		return (i, a) => (C(), c("div", {
			ref_key: "wrapperRef",
			ref: p,
			class: v(["fp-time-picker", [`fp-time-picker--${e.size}`, {
				"fp-time-picker--open": m.value,
				"fp-time-picker--disabled": e.disabled
			}]])
		}, [l("div", {
			class: "fp-time-picker__trigger",
			role: "combobox",
			"aria-expanded": m.value,
			"aria-haspopup": "listbox",
			tabindex: "0",
			onClick: R,
			onKeydown: U
		}, [
			e.modelValue ? (C(), c("span", qo, j(e.modelValue), 1)) : (C(), c("span", Jo, j(e.placeholder), 1)),
			e.clearable && B.value && !e.disabled ? (C(), c("button", {
				key: 2,
				type: "button",
				class: "fp-time-picker__clear",
				"aria-label": "清除",
				onClick: H
			}, " × ")) : s("", !0),
			a[1] ||= l("span", { class: "fp-time-picker__icon" }, "🕐", -1)
		], 40, Ko), (C(), o(n, { to: "body" }, [f(r, { name: "tp-dd" }, {
			default: V(() => [m.value ? (C(), c("div", {
				key: 0,
				class: "fp-time-picker__panel",
				style: y(h.value),
				role: "listbox",
				onMousedown: a[0] ||= W(() => {}, ["stop"])
			}, [
				e.use12Hours ? (C(), c("div", Yo, [(C(), c(t, null, D(["AM", "PM"], (e) => l("button", {
					key: e,
					type: "button",
					class: v(["fp-time-picker__option", { "fp-time-picker__option--selected": x.value === e }]),
					onClick: (t) => F(e)
				}, j(e), 11, Xo)), 64))])) : s("", !0),
				l("div", Zo, [(C(!0), c(t, null, D(w.value, (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-time-picker__option", { "fp-time-picker__option--selected": S.value === e }]),
					onClick: (t) => M(e)
				}, j(k(e)), 11, Qo))), 128))]),
				l("div", $o, [(C(!0), c(t, null, D(T.value, (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-time-picker__option", { "fp-time-picker__option--selected": b.value.m === e }]),
					onClick: (t) => N(e)
				}, j(k(e)), 11, es))), 128))]),
				g.value ? (C(), c("div", ts, [(C(!0), c(t, null, D(O.value, (e) => (C(), c("button", {
					key: e,
					type: "button",
					class: v(["fp-time-picker__option", { "fp-time-picker__option--selected": b.value.s === e }]),
					onClick: (t) => P(e)
				}, j(k(e)), 11, ns))), 128))])) : s("", !0)
			], 36)) : s("", !0)]),
			_: 1
		})]))], 2));
	}
}), [["__scopeId", "data-v-e1e327b5"]]), is = {
	key: 0,
	class: "fp-timeline__icon"
}, as = { class: "fp-timeline__body" }, os = { class: "fp-timeline__title" }, ss = {
	key: 0,
	class: "fp-timeline__content"
}, cs = {
	key: 1,
	class: "fp-timeline__time"
}, ls = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTimeline",
	props: {
		items: { default: () => [] },
		horizontal: {
			type: Boolean,
			default: !1
		},
		mode: { default: "left" },
		pending: {
			type: Boolean,
			default: !1
		},
		reverse: {
			type: Boolean,
			default: !1
		}
	},
	setup(e) {
		let n = e, r = {
			default: "var(--color-text-tertiary)",
			primary: "var(--color-accent)",
			success: "var(--color-success)",
			warning: "var(--color-warning)",
			danger: "var(--color-danger)",
			error: "var(--color-danger)",
			info: "var(--color-info)"
		}, i = a(() => n.reverse ? [...n.items].reverse() : n.items);
		function o(e) {
			return e.color || r[e.type || "default"] || r.default;
		}
		function u(e) {
			return n.mode === "right" ? "fp-timeline__item--right" : n.mode === "alternate" ? e % 2 == 0 ? "fp-timeline__item--left" : "fp-timeline__item--right" : "fp-timeline__item--left";
		}
		return (n, r) => (C(), c("ul", {
			class: v(["fp-timeline", { "fp-timeline--horizontal": e.horizontal }]),
			role: "list"
		}, [(C(!0), c(t, null, D(i.value, (t, r) => (C(), c("li", {
			key: r,
			class: v(["fp-timeline__item", [u(r), {
				"fp-timeline__item--large": t.size === "large",
				"fp-timeline__item--pending": e.pending && r === i.value.length - 1
			}]])
		}, [l("span", {
			class: v(["fp-timeline__dot", [`fp-timeline__dot--${t.type || "default"}`, { "fp-timeline__dot--hollow": t.hollow }]]),
			style: y({ "--fp-dot-color": o(t) }),
			"aria-hidden": "true"
		}, [O(n.$slots, "dot", {
			item: t,
			index: r
		}, () => [t.icon ? (C(), c("span", is, j(t.icon), 1)) : s("", !0)], !0)], 6), l("div", as, [
			l("div", os, j(t.title), 1),
			t.content ? (C(), c("div", ss, j(t.content), 1)) : s("", !0),
			t.timestamp || t.time ? (C(), c("div", cs, j(t.timestamp ?? t.time), 1)) : s("", !0)
		])], 2))), 128))], 2));
	}
}), [["__scopeId", "data-v-17865146"]]), us = E([]), ds = 0, fs = 3e3, ps = /* @__PURE__ */ new Map();
function ms(e, t = "info") {
	let n = typeof e == "string" ? {
		message: e,
		tone: t
	} : e, r = ++ds, i = n.type ?? n.tone ?? "info", a = {
		id: r,
		msg: n.message,
		tone: i,
		position: n.position ?? "top",
		closable: n.closable ?? !1
	};
	us.value.push(a), n.onClose && ps.set(r, n.onClose);
	let o = n.duration ?? fs;
	return o > 0 && setTimeout(() => {
		hs(r);
	}, o), r;
}
function hs(e) {
	if (!us.value.some((t) => t.id === e)) return;
	us.value = us.value.filter((t) => t.id !== e);
	let t = ps.get(e);
	t && (ps.delete(e), t());
}
//#endregion
//#region src/components/fp/FpToastHost.vue?vue&type=script&setup=true&lang.ts
var gs = { class: "fp-toast__msg" }, _s = ["onClick"], vs = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpToastHost",
	setup(e) {
		let r = {
			success: "#30d158",
			error: "#ff453a",
			warning: "#ff9f0a",
			info: "#0a84ff"
		}, u = [
			"top",
			"bottom",
			"top-left",
			"top-right",
			"bottom-left",
			"bottom-right"
		], d = a(() => {
			let e = {
				top: [],
				bottom: [],
				"top-left": [],
				"top-right": [],
				"bottom-left": [],
				"bottom-right": []
			};
			for (let t of us.value) e[t.position].push(t);
			return e;
		});
		return (e, a) => (C(), o(n, { to: "body" }, [(C(), c(t, null, D(u, (e) => l("div", {
			key: e,
			class: v(["fp-toast-host", `fp-toast-host--${e}`]),
			"aria-live": "polite",
			role: "status"
		}, [f(i, { name: "toast" }, {
			default: V(() => [(C(!0), c(t, null, D(d.value[e], (e) => (C(), c("div", {
				key: e.id,
				class: "fp-toast"
			}, [
				l("span", {
					class: "fp-toast__dot",
					style: y({ background: r[e.tone] })
				}, null, 4),
				l("span", gs, j(e.msg), 1),
				e.closable ? (C(), c("button", {
					key: 0,
					class: "fp-toast__close",
					"aria-label": "关闭提示",
					onClick: (t) => M(hs)(e.id)
				}, " ✕ ", 8, _s)) : s("", !0)
			]))), 128))]),
			_: 2
		}, 1024)], 2)), 64))]));
	}
}), [["__scopeId", "data-v-e68f916c"]]), ys = ["aria-describedby"], bs = ["id"], xs = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTooltip",
	props: {
		text: {},
		position: { default: "top" },
		disabled: {
			type: Boolean,
			default: !1
		},
		visible: { type: Boolean },
		trigger: { default: "hover" }
	},
	emits: [
		"update:visible",
		"show",
		"hide"
	],
	setup(e, { emit: t }) {
		let n = e, r = t, i = P(), o = a(() => n.visible !== void 0), s = E(n.visible ?? !1);
		function u(e) {
			n.disabled || s.value !== e && (s.value = e, r(e ? "show" : "hide"), o.value && r("update:visible", e));
		}
		z(() => n.visible, (e) => {
			e !== void 0 && s.value !== e && (s.value = e);
		});
		function d() {
			n.trigger !== "hover" || n.disabled || u(!0);
		}
		function f() {
			n.trigger !== "hover" || n.disabled || u(!1);
		}
		function p() {
			n.trigger !== "click" || n.disabled || u(!s.value);
		}
		function m() {
			n.trigger !== "focus" || n.disabled || u(!0);
		}
		function h() {
			n.trigger !== "focus" || n.disabled || u(!1);
		}
		return (t, n) => (C(), c("span", {
			class: v(["fp-tooltip", `fp-tooltip--${e.position}`]),
			"aria-describedby": e.disabled ? void 0 : s.value ? M(i) : void 0,
			onMouseenter: d,
			onMouseleave: f,
			onClick: p,
			onFocusin: m,
			onFocusout: h
		}, [O(t.$slots, "default", {}, void 0, !0), l("span", {
			id: M(i),
			class: v(["fp-tooltip__bubble", { "is-visible": s.value }]),
			role: "tooltip"
		}, j(e.text), 11, bs)], 42, ys));
	}
}), [["__scopeId", "data-v-c4b0e382"]]), Ss = [
	"checked",
	".indeterminate",
	"disabled"
], Cs = {
	key: 1,
	class: "fp-tree-node__loading",
	"aria-label": "加载中"
}, ws = {
	key: 3,
	class: "fp-tree-node__arrow fp-tree-node__arrow--leaf"
}, Ts = { class: "fp-tree-node__label" }, Es = {
	key: 0,
	class: "fp-tree-node__children"
}, Ds = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTreeNode",
	props: {
		node: {},
		level: {},
		expandedKeys: {},
		selectedKey: {},
		showLine: { type: Boolean },
		checkable: { type: Boolean },
		checkStrictly: { type: Boolean },
		lazy: { type: Boolean },
		checkedKeysSet: {},
		loadedNodes: {},
		loadingKeys: {},
		getNodeCheckState: { type: Function }
	},
	emits: [
		"toggle",
		"select",
		"check"
	],
	setup(e, { emit: n }) {
		let r = e, i = n, u = (e) => r.expandedKeys.has(e), d = (e) => r.selectedKey === e, f = a(() => {
			if (r.lazy) {
				let e = r.loadedNodes.get(r.node.key);
				if (e) return e;
			}
			return r.node.children;
		}), p = a(() => r.node.isLeaf === !0 ? !1 : r.lazy ? !0 : Array.isArray(r.node.children) && r.node.children.length > 0), m = a(() => r.loadingKeys.has(r.node.key)), h = a(() => r.getNodeCheckState(r.node));
		function g(e) {
			e.stopPropagation(), i("toggle", r.node.key);
		}
		function _() {
			r.node.disabled || i("select", r.node);
		}
		function b(e) {
			e.stopPropagation(), !r.node.disabled && i("check", r.node, !h.value.checked);
		}
		return (n, r) => {
			let a = k("FpTreeNode", !0);
			return C(), c("div", { class: v(["fp-tree-node", {
				"fp-tree-node--selected": d(e.node.key),
				"fp-tree-node--disabled": e.node.disabled
			}]) }, [l("div", {
				class: "fp-tree-node__content",
				style: y({ paddingLeft: `${e.level * 16 + 8}px` }),
				onClick: _
			}, [
				e.checkable ? (C(), c("input", {
					key: 0,
					type: "checkbox",
					class: "fp-tree-node__checkbox",
					checked: h.value.checked,
					".indeterminate": h.value.indeterminate,
					disabled: e.node.disabled,
					onClick: W(b, ["stop"])
				}, null, 40, Ss)) : s("", !0),
				m.value ? (C(), c("span", Cs)) : p.value ? (C(), c("span", {
					key: 2,
					class: v(["fp-tree-node__arrow", { "fp-tree-node__arrow--open": u(e.node.key) }]),
					onClick: g
				}, " ▶ ", 2)) : (C(), c("span", ws)),
				l("span", Ts, j(e.node.label), 1)
			], 4), p.value && u(e.node.key) ? (C(), c("div", Es, [(C(!0), c(t, null, D(f.value, (t) => (C(), o(a, {
				key: t.key,
				node: t,
				level: e.level + 1,
				"expanded-keys": e.expandedKeys,
				"selected-key": e.selectedKey,
				"show-line": e.showLine,
				checkable: e.checkable,
				"check-strictly": e.checkStrictly,
				lazy: e.lazy,
				"checked-keys-set": e.checkedKeysSet,
				"loaded-nodes": e.loadedNodes,
				"loading-keys": e.loadingKeys,
				"get-node-check-state": e.getNodeCheckState,
				onToggle: r[0] ||= (e) => i("toggle", e),
				onSelect: r[1] ||= (e) => i("select", e),
				onCheck: r[2] ||= (e, t) => i("check", e, t)
			}, null, 8, [
				"node",
				"level",
				"expanded-keys",
				"selected-key",
				"show-line",
				"checkable",
				"check-strictly",
				"lazy",
				"checked-keys-set",
				"loaded-nodes",
				"loading-keys",
				"get-node-check-state"
			]))), 128))])) : s("", !0)], 2);
		};
	}
}), [["__scopeId", "data-v-10d1c4aa"]]), Os = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTree",
	props: {
		data: {},
		defaultExpandedKeys: { default: () => [] },
		defaultExpandAll: {
			type: Boolean,
			default: !1
		},
		showLine: {
			type: Boolean,
			default: !1
		},
		selectedKey: { default: null },
		accordion: {
			type: Boolean,
			default: !1
		},
		checkable: {
			type: Boolean,
			default: !1
		},
		checkedKeys: { default: () => [] },
		lazy: {
			type: Boolean,
			default: !1
		},
		load: {
			type: Function,
			default: void 0
		},
		checkStrictly: {
			type: Boolean,
			default: !1
		}
	},
	emits: [
		"update:selectedKey",
		"nodeClick",
		"nodeExpand",
		"update:checkedKeys",
		"checkChange",
		"currentChange"
	],
	setup(e, { emit: n }) {
		let r = e, i = n;
		function a(e) {
			let t = [];
			for (let n of e) n.children?.length && (t.push(n.key), t.push(...a(n.children)));
			return t;
		}
		let s = E(new Set(r.defaultExpandAll ? a(r.data) : r.defaultExpandedKeys)), l = E(r.selectedKey), u = E(new Set(r.checkedKeys)), d = T(/* @__PURE__ */ new Map()), f = T(/* @__PURE__ */ new Set());
		function p(e) {
			return Array.isArray(e.children) && e.children.length > 0;
		}
		function m(e, t = []) {
			t.push(e.key);
			let n = e.children ?? d.get(e.key);
			if (n?.length) for (let e of n) m(e, t);
			return t;
		}
		function h(e = r.data) {
			let t = [];
			for (let n of e) {
				t.push(n);
				let e = n.children ?? d.get(n.key);
				e?.length && t.push(...h(e));
			}
			return t;
		}
		function g(e) {
			return h().find((t) => t.key === e) ?? null;
		}
		z(() => r.checkedKeys, (e) => {
			u.value = new Set(e ?? []);
		}), z(() => r.selectedKey, (e) => {
			if (e === l.value) return;
			l.value = e;
			let t = e == null ? null : g(e);
			i("currentChange", e, t);
		});
		async function _(e) {
			let t = new Set(s.value), n = t.has(e);
			if (n) t.delete(e);
			else if (r.accordion && t.clear(), t.add(e), r.lazy && !f.has(e) && !d.has(e)) {
				let t = g(e);
				if (t && !t.isLeaf && !p(t)) {
					f.add(e);
					try {
						let n = await r.load?.(t) ?? [];
						d.set(e, n);
					} finally {
						f.delete(e);
					}
				}
			}
			s.value = t, i("nodeExpand", e, !n);
		}
		function y(e) {
			let t = l.value !== e.key;
			l.value = e.key, i("update:selectedKey", e.key), i("nodeClick", e), t && i("currentChange", e.key, e);
		}
		function b(e) {
			if (r.checkStrictly) return {
				checked: u.value.has(e.key),
				indeterminate: !1
			};
			let t = e.children ?? d.get(e.key);
			if (!t || t.length === 0) return {
				checked: u.value.has(e.key),
				indeterminate: !1
			};
			let n = 0, i = !1;
			for (let e of t) {
				let t = b(e);
				t.checked && n++, t.indeterminate && (i = !0);
			}
			return n === t.length ? {
				checked: !0,
				indeterminate: !1
			} : n > 0 || i ? {
				checked: !1,
				indeterminate: !0
			} : {
				checked: !1,
				indeterminate: !1
			};
		}
		function x(e, t) {
			if (e.disabled) return;
			let n = new Set(u.value);
			if (r.checkStrictly) t ? n.add(e.key) : n.delete(e.key);
			else for (let r of m(e)) t ? n.add(r) : n.delete(r);
			u.value = n;
			let a = Array.from(n), o = a.map(g).filter((e) => !!e);
			i("update:checkedKeys", a), i("checkChange", a, o);
		}
		return (n, r) => (C(), c("div", { class: v(["fp-tree", { "fp-tree--line": e.showLine }]) }, [(C(!0), c(t, null, D(e.data, (t) => (C(), o(Ds, {
			key: t.key,
			node: t,
			level: 0,
			"expanded-keys": s.value,
			"selected-key": l.value,
			"show-line": e.showLine,
			checkable: e.checkable,
			"check-strictly": e.checkStrictly,
			lazy: e.lazy,
			"checked-keys-set": u.value,
			"loaded-nodes": d,
			"loading-keys": f,
			"get-node-check-state": b,
			onToggle: _,
			onSelect: y,
			onCheck: x
		}, null, 8, [
			"node",
			"expanded-keys",
			"selected-key",
			"show-line",
			"checkable",
			"check-strictly",
			"lazy",
			"checked-keys-set",
			"loaded-nodes",
			"loading-keys"
		]))), 128))], 2));
	}
}), [["__scopeId", "data-v-174e83d1"]]), ks = { class: "fp-typewriter" }, As = { class: "fp-typewriter__text" }, js = {
	key: 0,
	class: "fp-typewriter__cursor",
	"aria-hidden": "true"
}, Ms = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpTypewriter",
	props: {
		text: { default: "" },
		speed: { default: 50 },
		startDelay: { default: 0 },
		cursor: {
			type: Boolean,
			default: !0
		},
		loop: {
			type: Boolean,
			default: !1
		}
	},
	emits: ["done"],
	setup(e, { emit: t }) {
		let n = e, r = t, i = E(""), a, o;
		function u() {
			clearTimeout(a), clearTimeout(o), a = void 0, o = void 0;
		}
		function d() {
			if (er()) {
				i.value = n.text, r("done");
				return;
			}
			i.value = "";
			let e = 0, t = () => {
				if (e += 1, i.value = Array.from(n.text).slice(0, e).join(""), e >= Array.from(n.text).length) {
					r("done"), n.loop && (o = setTimeout(d, 2e3));
					return;
				}
				a = setTimeout(t, n.speed);
			};
			a = setTimeout(t, n.speed);
		}
		return z(() => n.text, () => {
			u(), o = setTimeout(d, n.startDelay);
		}, { immediate: !0 }), b(u), (t, n) => (C(), c("span", ks, [l("span", As, j(i.value), 1), e.cursor ? (C(), c("span", js)) : s("", !0)]));
	}
}), [["__scopeId", "data-v-56333e20"]]), Ns = ["multiple", "accept"], Ps = { class: "fp-upload__dragger-text" }, Fs = { class: "fp-upload__dragger-hint" }, Is = {
	key: 1,
	class: "fp-upload__cards"
}, Ls = ["src", "alt"], Rs = {
	key: 1,
	class: "fp-upload__card-file"
}, zs = ["title"], Bs = {
	key: 2,
	class: "fp-upload__card-mask"
}, Vs = { class: "fp-upload__card-mask-percent" }, Hs = { class: "fp-upload__card-mask-bar" }, Us = ["onClick"], Ws = ["src", "alt"], Gs = { class: "fp-upload__info" }, Ks = { class: "fp-upload__name" }, qs = { class: "fp-upload__meta" }, Js = {
	key: 0,
	class: "fp-upload__percent"
}, Ys = {
	key: 1,
	class: "fp-upload__status fp-upload__status--success"
}, Xs = {
	key: 2,
	class: "fp-upload__status fp-upload__status--error"
}, Zs = {
	key: 0,
	class: "fp-upload__progress"
}, Qs = ["onClick"], $s = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpUpload",
	props: {
		action: { default: "" },
		multiple: {
			type: Boolean,
			default: !1
		},
		accept: { default: "" },
		maxSize: { default: 0 },
		maxCount: { default: 0 },
		limit: { default: 0 },
		listType: { default: "text" },
		drag: {
			type: Boolean,
			default: !1
		},
		fileList: { default: () => [] },
		autoUpload: {
			type: Boolean,
			default: !0
		},
		showFileList: {
			type: Boolean,
			default: !0
		},
		headers: { default: () => ({}) },
		data: { default: () => ({}) },
		name: { default: "file" },
		withCredentials: {
			type: Boolean,
			default: !1
		},
		beforeUpload: {
			type: Function,
			default: void 0
		}
	},
	emits: [
		"update:fileList",
		"change",
		"success",
		"error",
		"exceed",
		"progress",
		"remove"
	],
	setup(e, { expose: n, emit: r }) {
		let i = e, o = r, u = E(null), f = E(!1), p = 0, m = E([...i.fileList]);
		z(() => i.fileList, (e) => {
			m.value = [...e];
		});
		let h = a(() => i.limit > 0 ? i.limit : i.maxCount), g = a(() => h.value > 0 && m.value.length >= h.value), _ = (e) => e.raw?.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(e.name);
		function b(e) {
			return e < 1024 ? `${e} B` : e < 1048576 ? `${(e / 1024).toFixed(1)} KB` : `${(e / 1048576).toFixed(1)} MB`;
		}
		function x() {
			o("update:fileList", m.value), o("change", m.value);
		}
		async function S(e) {
			if (!e || e.length === 0) return;
			let t = Array.from(e);
			if (h.value > 0) {
				let e = h.value - m.value.length;
				t.length > e && (o("exceed", t.slice(e)), t = t.slice(0, e));
			}
			i.maxSize > 0 && (t = t.filter((e) => !(e.size > i.maxSize * 1024 * 1024)));
			for (let e of t) {
				if (i.beforeUpload && !await i.beforeUpload(e)) continue;
				let t = {
					uid: ++p,
					name: e.name,
					size: e.size,
					status: "ready",
					percentage: 0,
					raw: e
				};
				e.type.startsWith("image/") && (t.url = URL.createObjectURL(e)), m.value.push(t), x(), i.autoUpload && i.action && w(t);
			}
		}
		function w(e) {
			if (!i.action || !e.raw) return;
			e.status = "uploading", e.percentage = 0;
			let t = new XMLHttpRequest(), n = new FormData();
			for (let [e, t] of Object.entries(i.data)) n.append(e, t);
			n.append(i.name, e.raw), i.withCredentials && (t.withCredentials = !0), t.upload.addEventListener("progress", (t) => {
				t.total > 0 && (e.percentage = Math.round(t.loaded / t.total * 100), o("progress", {
					percent: e.percentage,
					file: e
				}));
			}), t.addEventListener("load", () => {
				if (t.status >= 200 && t.status < 300) {
					e.status = "success", e.percentage = 100;
					let n = t.responseText;
					try {
						n = JSON.parse(t.responseText);
					} catch {}
					o("success", n, e);
				} else e.status = "error", o("error", /* @__PURE__ */ Error(`Upload failed: ${t.status}`), e);
				x();
			}), t.addEventListener("error", () => {
				e.status = "error", o("error", /* @__PURE__ */ Error("Network error"), e), x();
			}), t.open("POST", i.action);
			for (let [e, n] of Object.entries(i.headers)) t.setRequestHeader(e, n);
			t.send(n);
		}
		function T() {
			u.value?.click();
		}
		function k(e) {
			S(e.target.files), e.target.value = "";
		}
		function A(e) {
			e.preventDefault(), f.value = !1, S(e.dataTransfer?.files ?? null);
		}
		function M(e) {
			e.preventDefault(), f.value = !0;
		}
		function N() {
			f.value = !1;
		}
		function P(e) {
			let t = m.value.findIndex((t) => t.uid === e.uid);
			t >= 0 && (e.url && URL.revokeObjectURL(e.url), m.value.splice(t, 1), o("remove", e), x());
		}
		function F() {
			m.value.forEach((e) => e.url && URL.revokeObjectURL(e.url)), m.value = [], x();
		}
		return n({
			triggerInput: T,
			clearFiles: F,
			uploadFileItem: w
		}), (n, r) => (C(), c("div", { class: v(["fp-upload", `fp-upload--${e.listType}`]) }, [
			l("input", {
				ref_key: "inputRef",
				ref: u,
				type: "file",
				class: "fp-upload__input",
				multiple: e.multiple,
				accept: e.accept,
				onChange: k
			}, null, 40, Ns),
			e.listType === "picture-card" ? s("", !0) : (C(), c(t, { key: 0 }, [e.drag ? (C(), c("div", {
				key: 0,
				class: v(["fp-upload__dragger", { "fp-upload__dragger--active": f.value }]),
				role: "button",
				tabindex: "0",
				onClick: T,
				onKeydown: U(T, ["enter"]),
				onDrop: A,
				onDragover: M,
				onDragleave: N
			}, [r[1] ||= l("span", { class: "fp-upload__dragger-icon" }, "📤", -1), l("div", Ps, [r[0] ||= l("span", { class: "fp-upload__dragger-title" }, "点击或拖拽文件到此处", -1), l("span", Fs, j(e.accept ? `支持格式：${e.accept}` : "支持任意文件") + " " + j(e.maxSize ? `，单个不超过 ${e.maxSize}MB` : ""), 1)])], 34)) : (C(), c("button", {
				key: 1,
				type: "button",
				class: "fp-upload__btn",
				onClick: T
			}, [O(n.$slots, "default", {}, () => [r[2] ||= d("上传文件", -1)], !0)]))], 64)),
			e.listType === "picture-card" ? (C(), c("div", Is, [(C(!0), c(t, null, D(m.value, (e) => (C(), c("div", {
				key: e.uid,
				class: v(["fp-upload__card", { "fp-upload__card--error": e.status === "error" }])
			}, [
				_(e) && e.url ? (C(), c("img", {
					key: 0,
					src: e.url,
					alt: e.name,
					class: "fp-upload__card-img"
				}, null, 8, Ls)) : (C(), c("div", Rs, [r[3] ||= l("span", { class: "fp-upload__card-file-icon" }, "📄", -1), l("span", {
					class: "fp-upload__card-file-name",
					title: e.name
				}, j(e.name), 9, zs)])),
				e.status === "uploading" ? (C(), c("div", Bs, [l("div", Vs, j(e.percentage) + "% ", 1), l("div", Hs, [l("div", {
					class: "fp-upload__card-mask-bar-inner",
					style: y({ width: `${e.percentage}%` })
				}, null, 4)])])) : s("", !0),
				l("button", {
					type: "button",
					class: "fp-upload__card-remove",
					"aria-label": "移除文件",
					onClick: W((t) => P(e), ["stop"])
				}, " × ", 8, Us)
			], 2))), 128)), e.showFileList && !g.value ? (C(), c("div", {
				key: 0,
				class: "fp-upload__card fp-upload__card--trigger",
				role: "button",
				tabindex: "0",
				onClick: T,
				onKeydown: U(T, ["enter"])
			}, [...r[4] ||= [l("span", { class: "fp-upload__card-trigger-icon" }, "+", -1)]], 32)) : s("", !0)])) : e.showFileList && m.value.length > 0 ? (C(), c("ul", {
				key: 2,
				class: v(["fp-upload__list", { "fp-upload__list--picture": e.listType === "picture" }])
			}, [(C(!0), c(t, null, D(m.value, (t) => (C(), c("li", {
				key: t.uid,
				class: v(["fp-upload__item", `fp-upload__item--${t.status}`])
			}, [
				_(t) && t.url ? (C(), c("div", {
					key: 0,
					class: v(["fp-upload__thumb", { "fp-upload__thumb--lg": e.listType === "picture" }])
				}, [l("img", {
					src: t.url,
					alt: t.name
				}, null, 8, Ws)], 2)) : (C(), c("div", {
					key: 1,
					class: v(["fp-upload__thumb fp-upload__thumb--file", { "fp-upload__thumb--lg": e.listType === "picture" }])
				}, " 📄 ", 2)),
				l("div", Gs, [
					l("div", Ks, j(t.name), 1),
					l("div", qs, [d(j(b(t.size)) + " ", 1), t.status === "uploading" ? (C(), c("span", Js, j(t.percentage) + "% ", 1)) : t.status === "success" ? (C(), c("span", Ys, " ✓ 成功 ")) : t.status === "error" ? (C(), c("span", Xs, " ✕ 失败 ")) : s("", !0)]),
					t.status === "uploading" ? (C(), c("div", Zs, [l("div", {
						class: "fp-upload__progress-bar",
						style: y({ width: `${t.percentage}%` })
					}, null, 4)])) : s("", !0)
				]),
				l("button", {
					type: "button",
					class: "fp-upload__remove",
					"aria-label": "移除文件",
					onClick: (e) => P(t)
				}, " × ", 8, Qs)
			], 2))), 128))], 2)) : s("", !0)
		], 2));
	}
}), [["__scopeId", "data-v-9642d555"]]), ec = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpVirtualList",
	props: {
		items: {},
		data: {},
		itemSize: {},
		itemHeight: {},
		height: { default: 300 },
		remain: { default: 8 },
		buffer: { default: 5 }
	},
	emits: [
		"scroll",
		"start",
		"end"
	],
	setup(e, { expose: n, emit: r }) {
		let i = e, o = r, s = E(null), u = E(0), f = a(() => i.items ?? i.data ?? []), p = a(() => i.itemSize ?? i.itemHeight ?? 50), m = a(() => f.value.length * p.value), h = a(() => Math.max(i.remain, Math.ceil(i.height / p.value))), g = a(() => Math.max(0, Math.floor(u.value / p.value) - i.buffer)), _ = a(() => Math.min(f.value.length, g.value + h.value + i.buffer * 2)), v = a(() => f.value.slice(g.value, _.value).map((e, t) => ({
			item: e,
			index: g.value + t,
			offset: (g.value + t) * p.value
		}))), b = !1, x = !1;
		function S(e) {
			let t = e.target;
			u.value = t.scrollTop, o("scroll", e);
			let n = Math.floor(u.value / p.value) <= 0;
			n && !b && o("start", 0), b = n;
			let r = Math.max(0, m.value - i.height), a = t.scrollTop >= r - 1;
			a && !x && o("end", f.value.length - 1), x = a;
		}
		function w(e) {
			s.value && (s.value.scrollTop = e * p.value);
		}
		function T(e) {
			if (typeof e == "object" && e) {
				let t = e;
				return String(t.label ?? t.name ?? JSON.stringify(e));
			}
			return String(e);
		}
		return n({ scrollToIndex: w }), (n, r) => (C(), c("div", {
			ref_key: "containerRef",
			ref: s,
			class: "fp-virtual-list",
			style: y({ height: `${e.height}px` }),
			onScroll: S
		}, [l("div", {
			class: "fp-virtual-list__spacer",
			style: y({ height: `${m.value}px` })
		}, [(C(!0), c(t, null, D(v.value, ({ item: e, index: t, offset: r }) => (C(), c("div", {
			key: t,
			class: "fp-virtual-list__item",
			style: y({
				height: `${p.value}px`,
				transform: `translateY(${r}px)`
			})
		}, [O(n.$slots, "default", {
			item: e,
			index: t
		}, () => [d(j(T(e)), 1)], !0)], 4))), 128))], 4)], 36));
	}
}), [["__scopeId", "data-v-7569543b"]]), tc = { class: "fp-welcome__head" }, nc = {
	key: 0,
	class: "fp-welcome__icon"
}, rc = { class: "fp-welcome__heading" }, ic = {
	key: 0,
	class: "fp-welcome__title"
}, ac = {
	key: 1,
	class: "fp-welcome__desc"
}, oc = {
	key: 1,
	class: "fp-welcome__extra"
}, sc = {
	key: 0,
	class: "fp-welcome__prompts"
}, cc = ["onClick"], lc = { class: "fp-welcome__prompt-label" }, uc = {
	key: 0,
	class: "fp-welcome__prompt-desc"
}, dc = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpWelcome",
	props: {
		title: { default: "" },
		description: { default: "" },
		prompts: { default: () => [] },
		variant: { default: "filled" }
	},
	emits: ["promptClick"],
	setup(e) {
		return (n, r) => (C(), c("div", { class: v(["fp-welcome", `fp-welcome--${e.variant}`]) }, [l("div", tc, [
			n.$slots.icon ? (C(), c("span", nc, [O(n.$slots, "icon", {}, void 0, !0)])) : s("", !0),
			l("div", rc, [e.title ? (C(), c("h2", ic, j(e.title), 1)) : s("", !0), e.description ? (C(), c("p", ac, j(e.description), 1)) : s("", !0)]),
			n.$slots.extra ? (C(), c("div", oc, [O(n.$slots, "extra", {}, void 0, !0)])) : s("", !0)
		]), e.prompts.length ? (C(), c("div", sc, [(C(!0), c(t, null, D(e.prompts, (e) => (C(), c("button", {
			key: e.key,
			type: "button",
			class: "fp-welcome__prompt",
			onClick: (t) => n.$emit("promptClick", e)
		}, [l("span", lc, j(e.label), 1), e.description ? (C(), c("span", uc, j(e.description), 1)) : s("", !0)], 8, cc))), 128))])) : s("", !0)], 2));
	}
}), [["__scopeId", "data-v-0c86c3c3"]]), fc = {
	class: "fp-window__traffic",
	"aria-hidden": "true"
}, pc = ["title"], mc = { class: "fp-window__title" }, hc = { class: "fp-window__body" }, gc = {
	key: 0,
	class: "fp-window__footer"
}, _c = /*#__PURE__*/ Y(/* @__PURE__ */ p({
	__name: "FpWindow",
	props: {
		visible: {
			type: Boolean,
			default: !1
		},
		title: { default: "" },
		width: { default: "50%" },
		height: { default: void 0 },
		x: { default: void 0 },
		y: { default: void 0 },
		draggable: {
			type: Boolean,
			default: !0
		},
		resizable: {
			type: Boolean,
			default: !1
		},
		modal: {
			type: Boolean,
			default: !1
		},
		minimizable: {
			type: Boolean,
			default: !0
		},
		maximizable: {
			type: Boolean,
			default: !0
		},
		dark: {
			type: Boolean,
			default: !1
		},
		zIndex: { default: 1e3 }
	},
	emits: [
		"close",
		"minimize",
		"maximize",
		"focus",
		"update:visible"
	],
	setup(e, { emit: t }) {
		let i = e, u = t, d = E(null), p = 1e3, m = E(i.zIndex);
		function h() {
			p += 1, m.value = p, u("focus");
		}
		let g = E(0), _ = E(0), x = E(null), S = E(null), w = E(!1), T = E(!1), D = a(() => {
			let e = { zIndex: m.value };
			return T.value ? (e.left = "0", e.top = "0", e.width = "100vw", e.height = "100vh", e.borderRadius = "0", e) : (e.width = x.value === null ? typeof i.width == "number" ? `${i.width}px` : i.width : `${x.value}px`, i.height !== void 0 && i.height !== null && (e.height = typeof i.height == "number" ? `${i.height}px` : i.height), S.value !== null && (e.height = `${S.value}px`), i.x === void 0 ? (e.left = "50%", e.transform = `translateX(calc(-50% + ${g.value}px))`) : e.left = `${i.x + g.value}px`, i.y === void 0 ? (e.top = "50%", e.transform = i.x === void 0 ? `translate(calc(-50% + ${g.value}px), calc(-50% + ${_.value}px))` : `translateY(calc(-50% + ${_.value}px))`) : e.top = `${i.y + _.value}px`, e);
		});
		z(() => i.visible, (e) => {
			e && (g.value = 0, _.value = 0, x.value = null, S.value = null, w.value = !1, T.value = !1, h());
		});
		function k() {
			u("close"), u("update:visible", !1);
		}
		function A() {
			i.minimizable && (w.value = !w.value, u("minimize", w.value));
		}
		function M() {
			i.maximizable && (T.value = !T.value, u("maximize", T.value));
		}
		let N = 0, P = 0, F = 0, I = 0, L = !1;
		function B(e) {
			i.draggable && !T.value && (e.target.closest("button") || (L = !0, N = e.clientX, P = e.clientY, F = g.value, I = _.value, h(), window.addEventListener("mousemove", U), window.addEventListener("mouseup", G), e.preventDefault()));
		}
		function U(e) {
			L && (g.value = F + (e.clientX - N), _.value = I + (e.clientY - P));
		}
		function G() {
			L = !1, window.removeEventListener("mousemove", U), window.removeEventListener("mouseup", G);
		}
		let K = 0, ee = 0, q = 0, J = 0, Y = !1;
		function te(e) {
			if (!i.resizable || T.value) return;
			Y = !0, K = e.clientX, ee = e.clientY;
			let t = d.value;
			if (t) {
				let e = t.getBoundingClientRect();
				q = e.width, J = e.height;
			}
			window.addEventListener("mousemove", X), window.addEventListener("mouseup", ne), e.preventDefault(), e.stopPropagation();
		}
		function X(e) {
			Y && (x.value = Math.max(280, q + (e.clientX - K)), S.value = Math.max(160, J + (e.clientY - ee)));
		}
		function ne() {
			Y = !1, window.removeEventListener("mousemove", X), window.removeEventListener("mouseup", ne);
		}
		return b(() => {
			window.removeEventListener("mousemove", U), window.removeEventListener("mouseup", G), window.removeEventListener("mousemove", X), window.removeEventListener("mouseup", ne);
		}), (t, i) => (C(), o(n, { to: "body" }, [e.modal && e.visible ? (C(), c("div", {
			key: 0,
			class: "fp-window-overlay",
			onMousedown: h
		}, null, 32)) : s("", !0), f(r, { name: "fp-window-fade" }, {
			default: V(() => [e.visible ? (C(), c("div", {
				key: 0,
				ref_key: "windowRef",
				ref: d,
				class: v(["fp-window", {
					"fp-window--dark": e.dark,
					"fp-window--minimized": w.value,
					"fp-window--maximized": T.value
				}]),
				style: y(D.value),
				role: "dialog",
				"aria-modal": "true",
				onMousedown: h
			}, [
				l("div", {
					class: v(["fp-window__titlebar", { "fp-window__titlebar--draggable": e.draggable && !T.value }]),
					onMousedown: B,
					onDblclick: i[0] ||= (t) => e.maximizable && M
				}, [
					l("div", fc, [
						l("span", {
							class: "fp-window__dot fp-window__dot--red",
							role: "button",
							"aria-label": "关闭",
							title: "关闭",
							onClick: W(k, ["stop"])
						}),
						e.minimizable ? (C(), c("span", {
							key: 0,
							class: "fp-window__dot fp-window__dot--yellow",
							role: "button",
							"aria-label": "最小化",
							title: "最小化",
							onClick: W(A, ["stop"])
						})) : s("", !0),
						e.maximizable ? (C(), c("span", {
							key: 1,
							class: "fp-window__dot fp-window__dot--green",
							role: "button",
							"aria-label": "最大化",
							title: T.value ? "还原" : "最大化",
							onClick: W(M, ["stop"])
						}, null, 8, pc)) : s("", !0)
					]),
					l("span", mc, j(e.title), 1),
					l("button", {
						type: "button",
						class: "fp-window__close",
						"aria-label": "关闭窗口",
						onClick: W(k, ["stop"])
					}, " ✕ ")
				], 34),
				H(l("div", hc, [O(t.$slots, "default", {}, void 0, !0)], 512), [[R, !w.value]]),
				t.$slots.footer && !w.value ? (C(), c("div", gc, [O(t.$slots, "footer", {}, void 0, !0)])) : s("", !0),
				e.resizable && !T.value ? (C(), c("span", {
					key: 1,
					class: "fp-window__resize-handle",
					"aria-hidden": "true",
					onMousedown: W(te, ["stop"])
				}, null, 32)) : s("", !0)
			], 38)) : s("", !0)]),
			_: 3
		})]));
	}
}), [["__scopeId", "data-v-cceaf570"]]), vc = "fluidpill-theme", yc = typeof window < "u";
function bc() {
	if (!yc) return "auto";
	let e = localStorage.getItem(vc);
	return e === "light" || e === "dark" || e === "auto" ? e : "auto";
}
var xc = E(bc());
yc && B(() => {
	document.documentElement.dataset.theme = xc.value === "auto" ? "" : xc.value;
});
function Sc() {
	xc.value = xc.value === "auto" ? "light" : xc.value === "light" ? "dark" : "auto", yc && localStorage.setItem(vc, xc.value);
}
//#endregion
//#region src/composables/useSSE.ts
function Cc(e) {
	let t = [], n, r, i, a = !1;
	for (let o of e.split(/\r?\n/)) {
		if (o.startsWith(":")) continue;
		let e = o.indexOf(":"), s = e === -1 ? o : o.slice(0, e), c = e === -1 ? "" : o.slice(e + 1);
		switch (c.startsWith(" ") && (c = c.slice(1)), s) {
			case "data":
				t.push(c), a = !0;
				break;
			case "event":
				n = c, a = !0;
				break;
			case "id":
				r = c, a = !0;
				break;
			case "retry": {
				let e = Number(c);
				Number.isNaN(e) || (i = e);
				break;
			}
		}
	}
	return a ? {
		event: n,
		data: t.join("\n"),
		id: r,
		retry: i
	} : null;
}
function wc(e) {
	let t = "";
	function n(n) {
		t += n;
		let r = /\r?\n\r?\n/, i;
		for (; i = r.exec(t);) {
			let n = t.slice(0, i.index);
			t = t.slice(i.index + i[0].length);
			let r = Cc(n);
			r && e(r);
		}
	}
	function r() {
		if (t.trim()) {
			let n = Cc(t);
			n && e(n);
		}
		t = "";
	}
	return {
		feed: n,
		flush: r
	};
}
function Tc() {
	let e = E(!1), t = null;
	async function n(n) {
		r(), t = new AbortController(), e.value = !0;
		try {
			let e = n.fetch ?? globalThis.fetch, r = typeof n.request == "string" ? await e(n.request, { signal: t.signal }) : await e(new Request(n.request, { signal: t.signal }));
			if (!r.ok || !r.body) throw Error(`SSE request failed with status ${r.status}`);
			let i = wc((e) => {
				n.onEvent?.(e), (e.event === void 0 || e.event === "message") && n.onMessage(e.data);
			}), a = r.body.getReader(), o = new TextDecoder();
			for (;;) {
				let { done: e, value: t } = await a.read();
				if (e) break;
				i.feed(o.decode(t, { stream: !0 }));
			}
			i.feed(o.decode()), i.flush(), n.onDone?.();
		} catch (e) {
			e?.name !== "AbortError" && n.onError?.(e);
		} finally {
			e.value = !1, t = null;
		}
	}
	function r() {
		t?.abort(), t = null, e.value = !1;
	}
	return m() && S(r), {
		isStreaming: e,
		start: n,
		abort: r
	};
}
//#endregion
//#region src/composables/useChat.ts
var Ec = 0;
function Dc() {
	return Ec += 1, `fp-chat-${Date.now().toString(36)}-${Ec.toString(36)}`;
}
function Oc(e) {
	let t = E([]), n = E(!1), r = null;
	function i(e, n) {
		let r = t.value.find((t) => t.id === e);
		r && Object.assign(r, n);
	}
	async function a(a) {
		let o = a.trim();
		if (!o || n.value && !e.allowConcurrent) return;
		let s = {
			id: Dc(),
			role: "user",
			content: o,
			status: "done"
		}, c = typeof e.placeholder == "function" ? e.placeholder() : e.placeholder, l = {
			id: Dc(),
			role: "assistant",
			content: c ?? "",
			status: "pending"
		}, u = t.value.slice();
		t.value.push(s, l), n.value = !0;
		let d = "";
		try {
			await e.request({
				message: o,
				history: u,
				onUpdate: (e) => {
					d += e, i(l.id, {
						content: d,
						status: "streaming"
					});
				},
				onSuccess: (e) => {
					i(l.id, {
						content: e === void 0 ? d : e,
						status: "done"
					});
				},
				onError: (t) => {
					let n = typeof e.fallback == "function" ? e.fallback(t) : e.fallback;
					i(l.id, {
						status: "error",
						...n === void 0 ? {} : { content: n },
						...n === void 0 ? { meta: { error: t.message } } : {}
					});
				},
				onStream: (e) => {
					r = e;
				}
			});
		} finally {
			n.value = !1, r = null;
		}
	}
	function o() {
		r?.abort(), r = null;
		let e = t.value[t.value.length - 1];
		e && (e.status === "pending" || e.status === "streaming") && (e.status = "done"), n.value = !1;
	}
	function s() {
		t.value = [];
	}
	function c(e) {
		t.value = e;
	}
	return m() && S(o), {
		messages: t,
		isRequesting: n,
		send: a,
		stop: o,
		clear: s,
		setMessages: c
	};
}
//#endregion
//#region src/resolver.ts
var kc = /* @__PURE__ */ new Set(/* @__PURE__ */ "FpAccordion.FpAlert.FpAnchor.FpAurora.FpAvatar.FpBackTop.FpBadge.FpBorderBeam.FpBreadcrumb.FpBubble.FpBubbleList.FpButton.FpButtonGroup.FpCard.FpCarousel.FpCascader.FpCheckbox.FpCheckboxGroup.FpCol.FpConversations.FpDatePicker.FpDescriptions.FpDivider.FpDrawer.FpDropdown.FpEmpty.FpField.FpFieldDescription.FpFieldError.FpFieldGroup.FpFieldLabel.FpFlipWords.FpForm.FpFormItem.FpImage.FpInput.FpInputGroup.FpInputNumber.FpMenu.FpMeteor.FpModal.FpNotificationHost.FpPagination.FpPopover.FpProgress.FpRadio.FpRadioGroup.FpRate.FpRow.FpCol.FpSegmented.FpSelect.FpSender.FpSkeleton.FpSlider.FpSpace.FpSpotlight.FpStarField.FpStatistic.FpStepper.FpSwitch.FpTable.FpTabs.FpTag.FpTextGenerate.FpTextarea.FpThoughtChain.FpTiltCard.FpTimePicker.FpTimeline.FpToastHost.FpTooltip.FpTree.FpTreeNode.FpTypewriter.FpUpload.FpVirtualList.FpWelcome.FpWindow".split("."));
function Ac(e = {}) {
	let { importStyle: t = !0 } = e;
	return {
		type: "component",
		resolve(e) {
			if (kc.has(e)) return {
				name: e,
				from: "fluidpill",
				sideEffects: t ? "fluidpill/dist/fluidpill.css" : void 0
			};
		}
	};
}
//#endregion
//#region src/index.ts
var jc = {
	FpAccordion: te,
	FpAlert: ie,
	FpAnchor: ce,
	FpAurora: ue,
	FpAvatar: he,
	FpBackTop: ge,
	FpBadge: be,
	FpBorderBeam: xe,
	FpBreadcrumb: Te,
	FpBubble: Ne,
	FpBubbleList: Pe,
	FpButton: Le,
	FpButtonGroup: Be,
	FpCard: We,
	FpCarousel: Ye,
	FpCascader: dt,
	FpCheckbox: gt,
	FpCheckboxGroup: _t,
	FpCol: vt,
	FpConversations: wt,
	FpDatePicker: un,
	FpDescriptions: gn,
	FpDivider: vn,
	FpDrawer: Dn,
	FpDropdown: Nn,
	FpEmpty: zn,
	FpField: Vn,
	FpFieldDescription: Un,
	FpFieldError: Gn,
	FpFieldGroup: Yn,
	FpFieldLabel: Qn,
	FpFlipWords: nr,
	FpForm: ir,
	FpFormItem: lr,
	FpImage: mr,
	FpInput: wr,
	FpInputGroup: Or,
	FpInputNumber: Mr,
	FpMenu: Yr,
	FpMeteor: Qr,
	FpModal: ai,
	FpNotificationHost: _i,
	FpPagination: Ei,
	FpPopover: Oi,
	FpProgress: Wi,
	FpRadio: Ji,
	FpRadioGroup: Yi,
	FpRate: ea,
	FpRow: ta,
	FpSegmented: ia,
	FpSelect: ya,
	FpSender: Ta,
	FpSkeleton: Oa,
	FpSlider: Ma,
	FpSpace: Pa,
	FpSpotlight: Fa,
	FpStarField: Ra,
	FpStatistic: Wa,
	FpStepper: Xa,
	FpSwitch: $a,
	FpTable: Co,
	FpTabs: Oo,
	FpTag: ko,
	FpTextGenerate: Ao,
	FpTextarea: Fo,
	FpThoughtChain: Wo,
	FpTiltCard: Go,
	FpTimePicker: rs,
	FpTimeline: ls,
	FpToastHost: vs,
	FpTooltip: xs,
	FpTree: Os,
	FpTreeNode: Ds,
	FpTypewriter: Ms,
	FpUpload: $s,
	FpVirtualList: ec,
	FpWelcome: dc,
	FpWindow: _c
}, Mc = (e) => {
	Object.entries(jc).forEach(([t, n]) => {
		e.component(t, n);
	});
}, Nc = {
	install: Mc,
	version: "__VERSION__"
};
//#endregion
export { Ac as FluidPillResolver, te as FpAccordion, ie as FpAlert, ce as FpAnchor, ue as FpAurora, he as FpAvatar, ge as FpBackTop, be as FpBadge, xe as FpBorderBeam, Te as FpBreadcrumb, Ne as FpBubble, Pe as FpBubbleList, Le as FpButton, Be as FpButtonGroup, We as FpCard, Ye as FpCarousel, dt as FpCascader, gt as FpCheckbox, _t as FpCheckboxGroup, vt as FpCol, wt as FpConversations, un as FpDatePicker, gn as FpDescriptions, vn as FpDivider, Dn as FpDrawer, Nn as FpDropdown, zn as FpEmpty, Vn as FpField, Un as FpFieldDescription, Gn as FpFieldError, Yn as FpFieldGroup, Qn as FpFieldLabel, nr as FpFlipWords, ir as FpForm, lr as FpFormItem, mr as FpImage, wr as FpInput, Or as FpInputGroup, Mr as FpInputNumber, Yr as FpMenu, Qr as FpMeteor, ai as FpModal, _i as FpNotificationHost, Ei as FpPagination, Oi as FpPopover, Wi as FpProgress, Ji as FpRadio, Yi as FpRadioGroup, ea as FpRate, ta as FpRow, ia as FpSegmented, ya as FpSelect, Ta as FpSender, Oa as FpSkeleton, Ma as FpSlider, Pa as FpSpace, Fa as FpSpotlight, Ra as FpStarField, Wa as FpStatistic, Xa as FpStepper, $a as FpSwitch, Co as FpTable, Oo as FpTabs, ko as FpTag, Ao as FpTextGenerate, Fo as FpTextarea, Wo as FpThoughtChain, Go as FpTiltCard, rs as FpTimePicker, ls as FpTimeline, vs as FpToastHost, xs as FpTooltip, Os as FpTree, Ds as FpTreeNode, Ms as FpTypewriter, $s as FpUpload, ec as FpVirtualList, dc as FpWelcome, _c as FpWindow, di as clearNotifications, wc as createSSEParser, Nc as default, Mc as install, si as notifications, er as prefersReducedMotion, ui as removeNotification, li as showNotification, ms as showToast, xc as theme, us as toasts, Sc as toggleTheme, Oc as useChat, Xe as useClickOutside, bn as useFocusTrap, $n as useInView, fi as useNotifications, Tc as useSSE, Q as useSpring };

//# sourceMappingURL=fluidpill.es.js.map